// A person's own profile, for editing it.
//
// A profile on Nostr is replaced as a whole, so what isn't sent again is gone.
// It is read from the relays before the form opens and once more before it is
// saved. Only the fields that were changed are written anew. Everything else,
// also what bitvid doesn't know, is sent again as it was.
import { OwnList } from "./ownList.js";
import { nostrClient, requestDefaultExtensionPermissions } from "./nostrClientFacade.js";
import { getActiveSigner } from "./nostr/client.js";
import { getCachedNostrTools } from "./nostr/toolkit.js";
import { queueSignEvent } from "./nostr/signRequestQueue.js";
import { nextReplaceableCreatedAt } from "./nostr/replaceableCreatedAt.js";
import { publishEventToRelays, assertAnyRelayAccepted } from "./nostrPublish.js";
import { buildProfileMetadataEvent } from "./nostrEventSchemas.js";
import { sanitizeRelayList } from "./nostr/nip46Client.js";

export const PROFILE_FIELDS = [
  "name",
  "display_name",
  "about",
  "website",
  "nip05",
  "lud16",
  "picture",
  "banner",
];

function isSigned(event) {
  try {
    return getCachedNostrTools()?.verifyEvent(event) === true;
  } catch {
    return false;
  }
}

const relayAnswers = new OwnList({
  name: "profile",
  filters: (pubkey) => [{ kinds: [0], authors: [pubkey], limit: 1 }],
  matches: (event) => event.kind === 0 && isSigned(event),
});
// The newest one of each account that this visit has read or saved.
const newestSeen = new Map();

const isNewer = (event, than) =>
  !than ||
  event.created_at > than.created_at ||
  (event.created_at === than.created_at && event.id < than.id);

function parse(content) {
  try {
    const data = JSON.parse(content);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

const textOf = (data, field) => (typeof data?.[field] === "string" ? data[field] : "");

/** What the form shows of a profile. */
export const fieldsOf = (data) =>
  Object.fromEntries(PROFILE_FIELDS.map((field) => [field, textOf(data, field)]));

/**
 * The newest profile of an account that its owner signed.
 *
 * @returns {Promise<{event: object|null, data: object, isNew: boolean, silent: string[]}|null>}
 *   Null when it couldn't be read. Without an `event` no relay that answered has
 *   one; `isNew` says that they hold nothing else of the account either.
 */
export async function readOwnProfile(pubkey) {
  const { events, silent, answered } = await relayAnswers.ask(pubkey);
  for (const event of events) {
    if (isNewer(event, newestSeen.get(pubkey))) {
      newestSeen.set(pubkey, event);
    }
  }
  const event = newestSeen.get(pubkey) || null;
  if (event) {
    const data = parse(event.content);
    return answered.length && data ? { event, data, isNew: false, silent } : null;
  }
  if (!answered.length) {
    return null;
  }
  return { event: null, data: {}, isNew: await relayAnswers.isNew(pubkey, answered), silent };
}

/** The members of a JSON object, each exactly as it was written. */
function membersOf(json) {
  const members = [];
  let depth = 0;
  let start = 0;
  let inText = false;
  for (let i = 0; i < json.length; i += 1) {
    const char = json[i];
    if (inText) {
      if (char === "\\") i += 1;
      else if (char === '"') inText = false;
    } else if (char === '"') {
      inText = true;
    } else if (char === "{" || char === "[") {
      depth += 1;
      if (depth === 1) start = i + 1;
    } else if (char === "}" || char === "]" || (char === "," && depth === 1)) {
      if (char !== ",") depth -= 1;
      if (char === "," || depth === 0) {
        members.push(json.slice(start, i));
        start = i + 1;
      }
    }
  }
  return members
    .filter((text) => text.trim())
    .map((text) => ({ text, name: Object.keys(JSON.parse(`{${text}}`))[0] }));
}

/** The profile's text with these fields changed and the others left as they are. */
export function withChanges(content, changes) {
  const left = new Map(Object.entries(changes));
  const members = [];
  for (const { text, name } of membersOf(content || "{}")) {
    if (!Object.hasOwn(changes, name)) {
      members.push(text);
    } else if (left.has(name)) {
      if (changes[name]) members.push(`${JSON.stringify(name)}:${JSON.stringify(changes[name])}`);
      left.delete(name);
    }
  }
  for (const [name, value] of left) {
    if (value) members.push(`${JSON.stringify(name)}:${JSON.stringify(value)}`);
  }
  return `{${members.join(",")}}`;
}

/**
 * Fields the person changed that also changed elsewhere since the form was filled.
 */
export const changedElsewhere = (changes, before, now) =>
  Object.keys(changes).filter((field) => {
    const latest = textOf(now, field);
    return latest !== textOf(before, field) && latest !== changes[field];
  });

/** Signs with the account's own signer and sends. */
export async function saveOwnProfile(pubkey, profile, changes) {
  const signer =
    getActiveSigner() || (await nostrClient.ensureActiveSignerForPubkey(pubkey, { toSign: true }));
  if (typeof signer?.signEvent !== "function") {
    throw new Error("Sign in again to save your profile.");
  }
  if (signer.type === "extension" || signer.type === "nip07") {
    const permission = await requestDefaultExtensionPermissions();
    if (!permission.ok) {
      throw new Error("Your extension didn't allow signing.");
    }
  }
  const event = buildProfileMetadataEvent({
    pubkey,
    created_at: nextReplaceableCreatedAt(profile.event?.created_at),
    content: withChanges(profile.event?.content, changes),
  });
  if (profile.event) {
    event.tags = profile.event.tags.map((tag) => [...tag]);
  }
  const signed = await queueSignEvent(signer, event);
  if (signed?.pubkey !== pubkey || !isSigned(signed)) {
    throw new Error("It was signed by another account.");
  }
  const own = sanitizeRelayList(nostrClient.writeRelays);
  let relays = own.length ? own : sanitizeRelayList(nostrClient.relays);
  if (!profile.event) {
    // A silent relay may still hold an older one, so a first one doesn't go there.
    relays = relays.filter((url) => !profile.silent.includes(url));
  }
  const results = await publishEventToRelays(nostrClient.pool, relays, signed);
  assertAnyRelayAccepted(results, { context: "profile" });
  newestSeen.set(pubkey, signed);
  return signed;
}
