// js/nostr/deletions.js
//
// What relays say about deletions: a video's own "deleted" entry, and a deletion
// request (kind 5). Both count for the videos of the account that signed them.

import { recordTombstones, addressKey, versionKey, rootKey } from "./tombstones.js";

export const DELETED_MESSAGE = "This video was deleted by its author.";

const VIDEO_KIND = 30078;
const DELETION_KIND = 5;
const TOGETHER_MS = 400; // videos that come in this time are asked for at once
const PER_QUESTION = 100;
const LINK_WAIT_MS = 1500; // a link waits this long at most, later answers still count
const SHOW_AFTER_MS = 200;

const pages = new WeakMap(); // client → { asked, waiting, timer, gone, goneTimer }
const pageOf = (client) => {
  if (!pages.has(client)) {
    pages.set(client, { asked: new Set(), waiting: [], timer: null, gone: [], goneTimer: null });
  }
  return pages.get(client);
};

const later = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer?.unref?.(); // Node only: doesn't keep a process alive.
  return timer;
};

/** A "deleted" entry, also one without a title or an address. */
export function isDeletedEntry(event) {
  if (event?.kind !== VIDEO_KIND || !/^\s*\{/.test(event.content || "")) {
    return false;
  }
  try {
    return JSON.parse(event.content).deleted === true;
  } catch (error) {
    return false;
  }
}

export const isDeletion = (event) => event?.kind === DELETION_KIND || isDeletedEntry(event);

const tagValues = (event, name) =>
  (Array.isArray(event.tags) ? event.tags : [])
    .filter((tag) => Array.isArray(tag) && tag[0] === name && typeof tag[1] === "string" && tag[1])
    .map((tag) => tag[1]);

function namesIn(client, event) {
  const author = event.pubkey;
  if (event.kind === VIDEO_KIND) {
    const root = JSON.parse(event.content).videoRootId;
    return [
      ...(typeof root === "string" && root && !root.startsWith("LEGACY:") ? [rootKey(author, root.trim())] : []),
      ...tagValues(event, "d").slice(0, 1).map((name) => addressKey(author, name)),
    ];
  }
  const start = `${VIDEO_KIND}:${author}:`;
  const addresses = tagValues(event, "a").filter((address) => address.startsWith(start));
  const names = addresses.map((address) => address.slice(start.length)).filter(Boolean);
  const ids = tagValues(event, "e").filter((id) => addresses.length || client.allEvents.has(id));
  return [
    ...names.flatMap((name) => [addressKey(author, name), rootKey(author, name)]),
    ...ids.map((id) => versionKey(author, id)),
  ];
}

/** Every checked deletion comes here first, whatever was asked for. */
export function noteDeletion(client, event) {
  const gone = recordTombstones(client, namesIn(client, event), event.created_at);
  if (!gone.length) {
    return;
  }
  const page = pageOf(client);
  page.gone.push(...gone);
  page.goneTimer ??= later(() => {
    page.goneTimer = null;
    client.onVideosGone?.(page.gone.splice(0));
    client.saveLocalData?.("deletions");
  }, SHOW_AFTER_MS);
}

/**
 * Requests are small. The newest entry by address is as large as the video, so
 * it's only asked for where the relays weren't just asked for videos anyway.
 */
function questionsFor(videos, alsoNewest) {
  const authors = [...new Set(videos.map((video) => video.pubkey))];
  const names = [...new Set(videos.filter(alsoNewest).flatMap((video) => tagValues(video, "d").slice(0, 1)))];
  const addresses = [
    ...new Set(
      videos.flatMap((video) =>
        [...tagValues(video, "d").slice(0, 1), video.videoRootId]
          .filter(Boolean)
          .map((name) => `${VIDEO_KIND}:${video.pubkey}:${name}`),
      ),
    ),
  ];
  return [
    ...(names.length ? [{ kinds: [VIDEO_KIND], authors, "#d": names }] : []),
    { kinds: [DELETION_KIND], authors, "#a": addresses },
    { kinds: [DELETION_KIND], authors, "#e": videos.map((video) => video.id) },
  ];
}

const isAskable = (video) =>
  video?.id && video.pubkey && !video.foreign && !video.invalid && !video.deleted;

/** Without an answer nothing is known, and the video stands as before. */
async function ask(client, filters, relays) {
  if (typeof client.pool?.list !== "function" || typeof client.getSubscriptionManager !== "function") {
    return [];
  }
  return (await client.getSubscriptionManager().list({ filters, relays })) || [];
}

const atMost = (promise, ms) => {
  let timer;
  const limit = new Promise((resolve) => (timer = setTimeout(resolve, ms, [])));
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};

/**
 * Asks the relays about bitvid's own videos in a list, each one once a visit.
 * Nothing waits for it: what turns out to be deleted leaves the lists then.
 */
export function askAboutDeletions(client, videos) {
  if (!client || typeof client !== "object") {
    return;
  }
  const page = pageOf(client);
  for (const video of videos) {
    if (isAskable(video) && !page.asked.has(video.id)) {
      page.asked.add(video.id);
      page.waiting.push(video);
    }
  }
  // Kept videos can stand here before there is a connection. The next call asks.
  if (!page.waiting.length || typeof client.pool?.list !== "function") {
    return;
  }
  const isOnlyKept = ({ id }) => !client.rawEvents?.has(id);
  page.timer ??= later(async () => {
    page.timer = null;
    while (page.waiting.length) {
      await ask(client, questionsFor(page.waiting.splice(0, PER_QUESTION), isOnlyKept));
    }
  }, TOGETHER_MS);
}

/** For a video opened by its link: marks it when its author has deleted it. */
export async function settleDeletion(client, video, relays) {
  if (!isAskable(video)) {
    return;
  }
  pageOf(client).asked.add(video.id);
  await atMost(ask(client, questionsFor([video], () => true), relays), LINK_WAIT_MS);
  client.applyTombstoneGuard(video);
}

/**
 * Whether the video behind a link is deleted. When no relay has it any more, a
 * link that names its author can still tell.
 */
export async function wasDeleted(client, id, author = "", relays) {
  const known = client?.allEvents?.get(id);
  if (known && !known.invalid) {
    return known.deleted === true || client.isOlderThanTombstone(known);
  }
  if (!client || !/^[0-9a-f]{64}$/.test(author)) {
    return false;
  }
  const requests = ask(client, [{ kinds: [DELETION_KIND], authors: [author], "#e": [id] }], relays);
  return (await atMost(requests, LINK_WAIT_MS)).some(
    (event) => event.kind === DELETION_KIND && event.pubkey === author && tagValues(event, "e").includes(id),
  );
}
