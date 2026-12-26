// js/nostr/forgetOlderVideos.js

// What earlier versions kept matched a video's versions by its number alone. It
// has other names, isn't read any more, and goes. Relays give it all again.
const OLDER = ["bitvid:eventsCache:v1"];
const OLDER_DB = "bitvid-events-cache";

/** Waits for nothing: nobody reads the older ones any more. */
export function forgetOlderVideos() {
  try {
    OLDER.forEach((name) => localStorage.removeItem(name));
    globalThis.indexedDB?.deleteDatabase?.(OLDER_DB);
  } catch (error) {
    // Then they stay, unread.
  }
}
