// js/nostr/tombstones.js
//
// What the page knows to be deleted, and until when. A deletion names a video by
// its number, its address or a single version's id, always together with its
// author. It covers what was there up to its own time; a later version counts.

import { getActiveKey } from "./utils.js";
import { videoKey } from "../utils/videoKey.js";

const lower = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const timeOf = (video) => (Number.isFinite(video?.created_at) ? Math.floor(video.created_at) : 0);

export const addressKey = (author, name) => `${lower(author)}:${name}`;
export const rootKey = (author, root) => `ROOT:${videoKey({ pubkey: author, videoRootId: root })}`;
export const versionKey = (author, id) => `ID:${lower(author)}:${lower(id)}`;

function keysOf(video) {
  const name = video.tags?.find?.((tag) => tag?.[0] === "d" && tag[1])?.[1];
  return [
    getActiveKey(video),
    ...(name ? [addressKey(video.pubkey, name)] : []),
    ...(video.id ? [versionKey(video.pubkey, video.id)] : []),
  ];
}

export function isOlderThanTombstone(client, video) {
  const time = video && typeof video === "object" ? timeOf(video) : 0;
  return time > 0 && keysOf(video).some((key) => client.tombstones.get(key) >= time);
}

/**
 * Remember what is deleted, and take it off the page's own copy.
 * @returns {object[]} The videos that are gone because of it.
 */
export function recordTombstones(client, names, createdAt) {
  const at = Math.floor(Number(createdAt));
  const keys = names
    .map((key) => (typeof key === "string" ? key.trim() : ""))
    .filter((key) => key && at > 0 && !(client.tombstones.get(key) >= at));
  if (!keys.length) {
    return [];
  }
  const isCovered = (video) => video && timeOf(video) > 0 && timeOf(video) <= at;
  for (const key of keys) {
    client.tombstones.set(key, at);
    client.dirtyTombstones.add(key);
  }

  const named = new Set(keys);
  const gone = [];
  for (const video of new Set([...keys.map((key) => client.activeMap.get(key)), ...client.allEvents.values()])) {
    if (isCovered(video) && !video.deleted && keysOf(video).some((key) => named.has(key))) {
      video.deleted = true;
      gone.push(video);
    }
  }
  for (const key of new Set(gone.map(getActiveKey))) {
    if (isCovered(client.activeMap.get(key))) {
      client.activeMap.delete(key);
    }
    // Only one version was deleted: the newest of the others stands.
    for (const video of client.activeMap.has(key) ? [] : client.allEvents.values()) {
      if (!video.deleted && getActiveKey(video) === key && !(timeOf(client.activeMap.get(key)) >= timeOf(video))) {
        client.activeMap.set(key, video);
      }
    }
  }
  return gone;
}
