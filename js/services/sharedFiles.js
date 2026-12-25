// js/services/sharedFiles.js
//
// Two videos can use the same file: the same film uploaded twice gets the same
// address, and so does the same picture on a Blossom server. Before a replaced
// or deleted video's file is removed from the person's storage, this looks
// whether a relay has taken the change, and whether anything else of theirs
// still names the file.
//
// A removed file can't be brought back, one that stays can still be removed
// under "My Videos". So when bitvid can't be sure, the file stays.

import { askEveryRelay } from "../nostr/askEveryRelay.js";
import { getDTagValueFromTags } from "../nostr/nip71.js";
import { blobSha256FromUrl } from "./blossomService.js";

const VIDEO_KIND = 30078;
const PROFILE_KIND = 0;
const MOST_ENTRIES = 500;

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

/** What to look for: the address without its ending, so that a film's torrent counts too. */
function traceOf(url) {
  const sha256 = blobSha256FromUrl(url);
  if (sha256) {
    return `/${sha256}`;
  }
  const bare = decoded(url.trim().split(/[?#]/)[0]);
  return `${bare.replace(/\.[^/.]+$/, "")}.`.toLowerCase();
}

function readEntry(event) {
  let content = {};
  try {
    content = JSON.parse(event.content) || {};
  } catch {
    // Not readable as a video. Its text is still searched.
  }
  return {
    id: event.id,
    address: getDTagValueFromTags(event.tags) || event.id,
    root: content.videoRootId || "",
    at: event.created_at || 0,
    deleted: content.deleted === true,
    text: `${event.content} ${JSON.stringify(event.tags || [])}`,
  };
}

function readVideo(video) {
  return {
    id: video.id,
    address: getDTagValueFromTags(video.tags) || video.id,
    root: video.videoRootId || "",
    at: video.created_at || 0,
    deleted: video.deleted === true,
    text: JSON.stringify(video),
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
 * Which of these files may go: a relay has taken the change, and nobody else of
 * theirs uses the file.
 *
 * @param {object} args
 * @param {boolean} args.isTaken - has a relay taken the edit or the delete?
 * @param {object} args.client - the nostr client.
 * @param {string} args.pubkey - whose files these are.
 * @param {string[]} args.urls - the files that may go.
 * @param {object|null} [args.deleted] - what nostrService says after a delete.
 * @returns {Promise<{free: Set<string>, stays: ""|"not-taken"|"unsure"|"shared"}>}
 *   the files that may go, and why any other one stays.
 */
export async function filesThatMayGo({ isTaken, client, pubkey, urls, deleted = null }) {
  if (!isTaken) {
    return { free: new Set(), stays: "not-taken" };
  }
  const unsure = { free: new Set(), stays: "unsure" };
  if (!client?.pool || typeof client.getDeletePublishRelays !== "function") {
    return unsure;
  }
  const answers = await askEveryRelay(
    client.pool,
    client.getDeletePublishRelays(),
    [
      { kinds: [VIDEO_KIND], authors: [pubkey], "#t": ["video"], limit: MOST_ENTRIES },
      { kinds: [PROFILE_KIND], authors: [pubkey], limit: 1 },
    ],
    { isFind: () => false },
  );
  if (
    !answers.length ||
    answers.some(({ answered, events }) => !answered || events.length >= MOST_ENTRIES)
  ) {
    return unsure;
  }

  const entries = answers
    .flatMap(({ events }) => events)
    .filter((event) => event?.pubkey === pubkey)
    .map(readEntry);
  for (const video of client.allEvents?.values?.() || []) {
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
  const texts = entries
    .filter((entry) => entry.at === newest.get(entry.address) && !entry.deleted && !isGone(entry))
    .map(({ text }) => decoded(decoded(text)).replaceAll("\\/", "/").toLowerCase());

  const free = new Set(
    urls.filter((url) => {
      const trace = traceOf(url);
      return !texts.some((text) => text.includes(trace));
    }),
  );
  return { free, stays: urls.every((url) => free.has(url)) ? "" : "shared" };
}
