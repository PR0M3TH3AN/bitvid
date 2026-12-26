// js/nostr/forgetOlderVideos.js

// What earlier versions kept matched a video's versions by its number alone, or
// didn't know every deletion. It has other names, isn't read any more, and goes.
// Relays give it all again.
const OLDER = ["bitvid:eventsCache:v1", "bitvid:eventsCache:v2"];
const OLDER_DBS = ["bitvid-events-cache", "bitvid-events-cache-2"];

/** Waits for nothing: nobody reads the older ones any more. */
export function forgetOlderVideos() {
  try {
    OLDER.forEach((name) => localStorage.removeItem(name));
    OLDER_DBS.forEach((name) => globalThis.indexedDB?.deleteDatabase?.(name));
  } catch (error) {
    // Then they stay, unread.
  }
}
