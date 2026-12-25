// A built-in list of accounts and file hosts that are never shown.
//
// It is part of the code, so it holds whatever the site's lists or a visitor's
// settings say. Entries are SHA-256 hashes: of the account's hex key, and of the
// host name. A host entry covers its subdomains too.
//
// Notes are dropped where they arrive from a relay (`shimLegacySimplePoolMethods`)
// and where they are read as a video. Copies kept in the browser, playback and
// link previews ask here as well.
//
// Plain ESM without DOM access: api/og.js uses it too.

import { bytesToHex, sha256 } from "../vendor/crypto-helpers.bundle.min.js";

// The first entry of each list is made up, for the tests.
const ACCOUNTS = new Set([
  "f74c05235d081c97bb70f402088a99a9f83daa45050105b7859d6d2e6afe602c",
  "49e306e138424732c441988d6df94fd66cae7ec53ae936fcb065a7c7c8a3d70e",
]);
const HOSTS = new Set([
  "74ac125483433aab1a3d63c781314df80e0c063e0f77a34a5712d1219e241c22",
  "a34c017813d24e66b7aec345244d0c1ebc3d47ed41d7cccb5c2baf34ce3731ed",
]);

export const NOT_AVAILABLE_MESSAGE = "This video isn't available.";

const VIDEO_KINDS = new Set([21, 22, 30078, 34235, 34236]);
// Where a note or a video names its files and pictures. Titles, descriptions and
// links to other pages are not looked at.
const ADDRESS_FIELDS = [
  "url", "magnet", "rawMagnet", "originalMagnet", "thumbnail", "poster", "image",
  "ws", "xs", "infoJsonUrl", "sources", "storagePointer",
];
const TEXT_TAGS = new Set([
  "title", "summary", "alt", "description", "subject", "content-warning", "t", "r", "e", "a", "p", "d",
]);

const encoder = new TextEncoder();
const hash = (text) => bytesToHex(sha256(encoder.encode(text)));

/** Remembers answers, so that long lists cost one hash per account or address. */
function remember(answer, limit = 5000) {
  const known = new Map();
  return (key) => {
    let value = known.get(key);
    if (value === undefined) {
      value = answer(key);
      if (known.size >= limit) known.clear();
      known.set(key, value);
    }
    return value;
  };
}

const accountListed = remember((hexKey) => ACCOUNTS.has(hash(hexKey)));

const hostListed = remember((host) => {
  const labels = host.split(".");
  return labels.some((_, index) => HOSTS.has(hash(labels.slice(index).join("."))));
});

function hostOf(address, base) {
  try {
    return new URL(address, base).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return "";
  }
}

function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    // One broken escape must not hide the rest of the address.
    return text.replace(/%[0-9a-f]{2}/gi, (code) => {
      const value = parseInt(code.slice(1), 16);
      return value < 128 ? String.fromCharCode(value) : code;
    });
  }
}

const addressListed = remember((address) => {
  // Browsers ignore line breaks and tabs inside an address.
  let text = address.replace(/[\t\n\r]/g, "").trim();
  if (hostListed(hostOf(text, "https://page.invalid/"))) return true;
  // A magnet link or an imeta entry holds addresses inside, sometimes escaped.
  for (let round = 0; round < 3; round += 1) {
    for (const part of text.split(/(?=\b(?:https?|wss?|udp|ftp):)/i).slice(0, 200)) {
      const host = hostOf(part.split(/[\s&"'<>|]/)[0]);
      if (host && hostListed(host)) return true;
    }
    const next = decoded(text);
    if (next === text) break;
    text = next;
  }
  return false;
});

/** @param {unknown} pubkey The account's hex key. */
export function isNeverShownAccount(pubkey) {
  return typeof pubkey === "string" && accountListed(pubkey.trim().toLowerCase());
}

/** A web address, a magnet link, or a list or object holding such. */
export function isNeverShownAddress(value, depth = 0) {
  if (typeof value === "string") return value !== "" && addressListed(value);
  if (!value || typeof value !== "object" || depth > 4) return false;
  return Object.values(value).some((entry) => isNeverShownAddress(entry, depth + 1));
}

function tagsListed(tags) {
  return (
    Array.isArray(tags) &&
    tags.some((tag) => Array.isArray(tag) && !TEXT_TAGS.has(tag[0]) && isNeverShownAddress(tag.slice(1)))
  );
}

/** For a video as the lists and the player hold it, also one kept in the browser. */
export function isNeverShownVideo(video) {
  if (!video || typeof video !== "object") return false;
  return (
    isNeverShownAccount(video.pubkey) ||
    ADDRESS_FIELDS.some((field) => isNeverShownAddress(video[field])) ||
    isNeverShownAddress(video.nip71?.imeta) ||
    tagsListed(video.tags)
  );
}

const droppedIds = new Set();

/** For a note as it comes from a relay: any by a listed account, or a video. */
export function isNeverShownEvent(event) {
  if (!event || typeof event !== "object") return false;
  let listed = isNeverShownAccount(event.pubkey);
  if (!listed && VIDEO_KINDS.has(Number(event.kind))) {
    listed = tagsListed(event.tags);
    if (!listed && typeof event.content === "string" && event.content.trimStart().startsWith("{")) {
      try {
        listed = isNeverShownVideo(JSON.parse(event.content));
      } catch {
        // Not a note of ours; it isn't read as a video either.
      }
    }
  }
  if (listed && typeof event.id === "string") {
    if (droppedIds.size >= 5000) droppedIds.clear();
    droppedIds.add(event.id);
  }
  return listed;
}

/** True when a note with this id was dropped, so that a link to it can say so. */
export function wasNeverShown(eventId) {
  return droppedIds.has(eventId);
}
