// The address a tip is sent to.
//
// It stands in the creator's profile. The relays are asked for it before a tip,
// and the newest one that the creator signed counts.
import { nostrClient } from "../nostrClientFacade.js";
import { relayManager } from "../relayManager.js";
import { askEveryRelay } from "../nostr/askEveryRelay.js";
import { sanitizeRelayList } from "../nostr/nip46Client.js";
import { DEFAULT_RELAY_URLS, getCachedNostrTools } from "../nostr/toolkit.js";
import { devLogger } from "../utils/logger.js";
import { isSameLightningAddress } from "./zapSplitRules.js";

export const ADDRESS_NOT_CHECKED_MESSAGE =
  "bitvid couldn't check this creator's address. Nothing was sent. Try again.";
export const NO_ADDRESS_MESSAGE =
  "This creator has not configured a Lightning address yet.";
export const PAID_AT_BITVID_MESSAGE =
  "This creator is paid at bitvid's own address, so all of it goes to bitvid. Nothing was sent. Press Send again if that's fine.";

const STORAGE_KEY = "bitvid:creator-addresses";
const KEPT_AT_MOST = 200;
// Read when the tip form opens; pressing Send uses the same answer this long.
const FRESH_MS = 60_000;

const reads = new Map(); // pubkey -> { at, promise }

const isNewer = (one, than) =>
  !than ||
  one.created_at > than.created_at ||
  (one.created_at === than.created_at && one.id <= than.id);

function isGenuine(event, pubkey) {
  try {
    return (
      event?.kind === 0 &&
      event.pubkey === pubkey &&
      getCachedNostrTools()?.verifyEvent(event) === true
    );
  } catch {
    return false;
  }
}

function addressIn(content) {
  let data;
  try {
    data = JSON.parse(content);
  } catch {
    return "";
  }
  const textOf = (value) => (typeof value === "string" ? value.trim() : "");
  return textOf(data?.lud16) || textOf(data?.lud06);
}

function keptAddresses() {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(kept) ? kept.filter((entry) => entry?.pubkey) : [];
  } catch {
    return [];
  }
}

function keep(entry) {
  const others = keptAddresses().filter(({ pubkey }) => pubkey !== entry.pubkey);
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([entry, ...others].slice(0, KEPT_AT_MOST)),
    );
  } catch (error) {
    devLogger.warn("[tip] Couldn't keep the checked address", error);
  }
}

async function read(pubkey) {
  if (!nostrClient.pool && typeof nostrClient.ensurePool === "function") {
    await nostrClient.ensurePool().catch(() => null);
  }
  let relays = sanitizeRelayList([
    ...relayManager.getAllRelayUrls(),
    ...(nostrClient.relays || []),
  ]);
  if (!relays.length) {
    relays = sanitizeRelayList(Array.from(DEFAULT_RELAY_URLS));
  }
  const isFind = (event) => isGenuine(event, pubkey);
  const answers = await askEveryRelay(
    nostrClient.pool,
    relays,
    [{ kinds: [0], authors: [pubkey], limit: 1 }],
    { isFind },
  );
  const genuine = answers.flatMap(({ events }) => events).filter(isFind);
  if (!genuine.length) {
    throw new Error(ADDRESS_NOT_CHECKED_MESSAGE);
  }
  // A relay may still hold an older one than this browser has checked before.
  let newest = keptAddresses().find((entry) => entry.pubkey === pubkey) || null;
  for (const { id, created_at, content } of genuine) {
    if (isNewer({ id, created_at }, newest)) {
      newest = { pubkey, id, created_at, address: addressIn(content) };
    }
  }
  keep(newest);
  return newest.address;
}

/**
 * The address in the newest profile that this creator signed; "" without one.
 * Throws when it can't be checked.
 * @returns {Promise<string>}
 */
export function readCreatorAddress(pubkey) {
  if (!pubkey) {
    return Promise.reject(new Error(ADDRESS_NOT_CHECKED_MESSAGE));
  }
  const before = reads.get(pubkey);
  if (before && Date.now() - before.at < FRESH_MS) {
    return before.promise;
  }
  const entry = { at: Date.now(), promise: read(pubkey) };
  reads.set(pubkey, entry);
  entry.promise.catch(() => {
    if (reads.get(pubkey) === entry) {
      reads.delete(pubkey);
    }
  });
  return entry.promise;
}

/**
 * The checked address, or an error that says why nothing was sent.
 * @param {object} tip
 * @param {string} tip.shown - the address the page has used so far.
 * @param {string} tip.platformAddress - bitvid's own.
 * @param {(address: string) => void} tip.onRead - takes over the checked one.
 */
export async function addressForTip({
  pubkey,
  shown,
  platformAddress,
  onRead,
  readAddress = readCreatorAddress,
}) {
  const address = await readAddress(pubkey);
  if (!isSameLightningAddress(address, shown)) {
    onRead(address);
  }
  if (!address) {
    throw new Error(NO_ADDRESS_MESSAGE);
  }
  // The form said that the creator gets most of it. Say so before it isn't true.
  if (
    isSameLightningAddress(address, platformAddress) &&
    !isSameLightningAddress(shown, platformAddress)
  ) {
    throw new Error(PAID_AT_BITVID_MESSAGE);
  }
  return address;
}
