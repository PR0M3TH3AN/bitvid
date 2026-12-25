// js/services/sharedFiles.js
//
// Two videos can use the same file: the same film uploaded twice gets the same
// address. Before a replaced or deleted video's file is removed from the
// person's storage, this looks whether a relay has taken the change, and
// whether anything else of theirs still names the file.
//
// A removed file can't be brought back, one that stays can still be removed
// under "My Videos". So when bitvid can't be sure, the file stays.
//
// Files on a Blossom server always stay: their address is the same in every
// app, so a post or an article elsewhere may show them too.

import { askEveryRelay } from "../nostr/askEveryRelay.js";
import { getDTagValueFromTags } from "../nostr/nip71.js";
import { devLogger } from "../utils/logger.js";
import { safeEncodeNpub } from "../utils/nostrHelpers.js";
import { collectVideoStorageKeys } from "../utils/storagePointer.js";
import r2Service from "./r2Service.js";
import storageService from "./storageService.js";

const VIDEO_KIND = 30078;
const PROFILE_KIND = 0;
const PAGE_SIZE = 500;
// Asking ends here, and bitvid isn't sure: after this many pages with videos on
// them, or after this long. Pages with only deleted entries don't count.
const MOST_PAGES = 40;
const MOST_MS = 45_000;
const ANSWER_MS = 8000;

function decoded(text) {
  // Addresses inside a magnet link are written with %3A and %2F.
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
}

/**
 * What to look for: the file's own path, without the address in front of it. A
 * storage can have had another address when an older video was put up. The
 * ending is left out, so that a film's torrent counts too.
 */
function traceOf(key) {
  return `/${decoded(key).replace(/\.[^/.]+$/, "")}.`.toLowerCase();
}

/** Until October 2025 bitvid wrote a private video's magnet link backwards. */
function backwards(magnet) {
  return typeof magnet === "string" ? [...magnet].reverse().join("") : "";
}

function readEntry(event) {
  let content = null;
  try {
    content = JSON.parse(event.content || "{}");
  } catch {
    // Sealed or broken: it may name the file.
  }
  const isReadable = Boolean(content) && typeof content === "object";
  content = isReadable ? content : {};
  return {
    isReadable,
    id: event.id,
    address: getDTagValueFromTags(event.tags) || event.id,
    root: content.videoRootId || "",
    at: event.created_at || 0,
    deleted: content.deleted === true,
    text: `${event.content} ${JSON.stringify(event.tags || [])} ${backwards(content.magnet)}`,
  };
}

function readVideo(video) {
  return {
    isReadable: true,
    id: video.id,
    address: getDTagValueFromTags(video.tags) || video.id,
    root: video.videoRootId || "",
    at: video.created_at || 0,
    deleted: video.deleted === true,
    text: `${JSON.stringify(video)} ${backwards(video.rawMagnet || video.magnet)}`,
  };
}

/** Is this one of the entries that were just deleted? */
function goneAfter(deleted) {
  if (!deleted) {
    return () => false;
  }
  const reverts = Array.isArray(deleted.result?.reverts) ? deleted.result.reverts : [];
  const known = new Set(
    [
      deleted.videoRootId,
      ...reverts.map(({ targetId }) => targetId),
      ...reverts.map(({ event }) => getDTagValueFromTags(event?.tags)),
    ].filter(Boolean),
  );
  return ({ id, address, root }) => known.has(id) || known.has(address) || known.has(root);
}

/**
 * Everything one relay holds of this person's videos, and their profile; null
 * when it stopped answering. A relay may give fewer entries than it is asked
 * for, so only "nothing older" is the end.
 */
async function askForAll(pool, url, pubkey) {
  const held = new Map();
  const end = Date.now() + MOST_MS;
  let until;
  let pages = 0;
  while (pages < MOST_PAGES && Date.now() < end) {
    const videos = { kinds: [VIDEO_KIND], authors: [pubkey], "#t": ["video"], limit: PAGE_SIZE };
    const filters = held.size
      ? [{ ...videos, until }]
      : [videos, { kinds: [PROFILE_KIND], authors: [pubkey], limit: 1 }];
    const [{ answered, events }] = await askEveryRelay(pool, [url], filters, {
      isFind: () => false,
      timeoutMs: Math.min(ANSWER_MS, end - Date.now()),
    });
    if (!answered) {
      return null;
    }
    const more = events.filter(({ id }) => !held.has(id));
    more.forEach((event) => held.set(event.id, event));
    const times = more.filter(({ kind }) => kind === VIDEO_KIND).map((event) => event.created_at);
    if (!times.length) {
      return [...held.values()];
    }
    until = Math.min(...times);
    pages += more.some((event) => !readEntry(event).deleted) ? 1 : 0;
  }
  return null;
}

/**
 * What this person's videos and profile name, on their own relays and on this
 * page.
 *
 * @param {object} args
 * @param {object} args.client - the nostr client.
 * @param {string} args.pubkey - whose entries.
 * @param {object|null} [args.deleted] - what nostrService says after a delete.
 * @returns {Promise<{sure: boolean, names: (key: string) => boolean}>} `names`
 *   takes a file's path in the storage, like `u/npub1…/film.mp4`. `sure` is
 *   false when a relay didn't answer or an entry can't be read: then a file
 *   that isn't named may still be in use.
 */
export async function findFilesInUse({ client, pubkey, deleted = null }) {
  const relays = client?.pool ? client.getDeletePublishRelays?.() || [] : [];
  const answers = await Promise.all(relays.map((url) => askForAll(client.pool, url, pubkey)));

  const entries = answers
    .flatMap((events) => events || [])
    .filter((event) => event?.pubkey === pubkey)
    .map(readEntry);
  for (const video of client?.allEvents?.values?.() || []) {
    if (video?.pubkey === pubkey) {
      entries.push(readVideo(video));
    }
  }

  // Only the newest version at an address counts: an older one still names the
  // file that was replaced.
  const newest = new Map();
  for (const { address, at } of entries) {
    newest.set(address, Math.max(at, newest.get(address) ?? 0));
  }
  const isGone = goneAfter(deleted);
  const current = entries.filter(
    (entry) => entry.at === newest.get(entry.address) && !entry.deleted && !isGone(entry),
  );
  const texts = current.map(({ text }) =>
    decoded(decoded(text)).replaceAll("\\/", "/").toLowerCase(),
  );

  return {
    sure:
      answers.length > 0 &&
      answers.every(Boolean) &&
      current.every(({ isReadable }) => isReadable),
    names: (key) => {
      const trace = traceOf(key);
      return texts.some((text) => text.includes(trace));
    },
  };
}

/**
 * Which of these files may go: a relay has taken the change, and nobody else of
 * theirs uses the file.
 *
 * @param {object} args - as for `findFilesInUse`, and:
 * @param {boolean} args.isTaken - has a relay taken the edit or the delete?
 * @param {string[]} args.keys - the paths of the files that may go.
 * @returns {Promise<{free: Set<string>, stays: ""|"not-taken"|"unsure"|"shared"}>}
 *   the files that may go, and why any other one stays.
 */
export async function filesThatMayGo({ isTaken, keys, ...whose }) {
  if (!isTaken) {
    return { free: new Set(), stays: "not-taken" };
  }
  const { sure, names } = await findFilesInUse(whose);
  if (!sure) {
    return { free: new Set(), stays: "unsure" };
  }
  const free = new Set(keys.filter((key) => !names(key)));
  return { free, stays: free.size === new Set(keys).size ? "" : "shared" };
}

/** The address below which this person's storage serves its files. */
async function storageAddress(pubkey) {
  const settings = await r2Service.resolveConnection(safeEncodeNpub(pubkey) || "");
  if (settings) {
    return settings.publicBaseUrl || settings.baseDomain || "";
  }
  // A locked S3 connection isn't handed out, but its address is known.
  const connections = await storageService.listConnections(pubkey);
  const chosen = connections.find(({ meta }) => meta?.defaultForUploads) || connections[0];
  return chosen?.meta?.publicBaseUrl || chosen?.meta?.baseDomain || "";
}

/**
 * Removes a video's film (with its torrent) and picture from the person's
 * storage, if they may go. Never throws: the edit or delete itself is done.
 *
 * @param {object} args - as for `filesThatMayGo`, with instead of `keys`:
 * @param {{url?: string, thumbnail?: string}} args.files
 * @returns {Promise<""|"not-taken"|"unsure"|"shared"|"locked"|"failed">} why a
 *   file is still there, or "" when none of theirs is.
 */
export async function removeUnusedFiles({ files, pubkey, ...change }) {
  let isTheirs = false;
  try {
    const publicBaseUrl = await storageAddress(pubkey);
    // The first path is the file's own; a film's torrent comes after it.
    const theirs = [{ url: files.url }, { thumbnail: files.thumbnail }]
      .map((file) => ({ file, key: collectVideoStorageKeys({ videos: [file], publicBaseUrl })[0] }))
      .filter(({ key }) => key);
    if (!theirs.length) {
      return "";
    }
    isTheirs = true;

    const { free, stays } = await filesThatMayGo({
      ...change,
      pubkey,
      keys: theirs.map(({ key }) => key),
    });
    const unused = theirs.filter(({ key }) => free.has(key)).map(({ file }) => file);
    if (unused.length) {
      const cleanup = await r2Service.deleteVideoStorage({ videos: unused, pubkey });
      devLogger.log("[files] Storage cleanup:", cleanup);
      if (cleanup.skipped && !storageService.isUnlocked(pubkey)) {
        return "locked";
      }
      if (cleanup.skipped || cleanup.failed.length) {
        return "failed";
      }
    }
    return stays;
  } catch (error) {
    devLogger.warn("[files] Storage cleanup failed:", error);
    return isTheirs ? "failed" : "";
  }
}
