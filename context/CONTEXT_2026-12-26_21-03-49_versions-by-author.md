# A video's versions are its author's own

Goal: two authors may both call a video "video1", and both have it in the lists, each with its own edits, date, details and deletion.

Touches: `js/utils/videoKey.js` (new), `js/nostr/utils.js` and every place that puts versions of a video together, `js/nostr/forgetOlderVideos.js` (new), `docs/nostr-client-overview.md`.
