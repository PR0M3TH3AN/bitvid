# A deleted video stays deleted

Goal: whoever deletes a video can rely on it. One relay that missed the deletion doesn't bring the video back, a link says what happened, and the page says which relays haven't answered.

Touches: `js/nostr/deletions.js`, `js/nostr/tombstones.js`, `js/nostr/sendDeletion.js`, `js/app/deletionWords.js` (all new), `js/nostr/listCheck.js`, `js/nostr/nip71.js`, `js/nostr/client.js`, `js/services/nostrService.js`, `js/app.js`, `js/app/playbackCoordinator.js`, `js/embed.js`, `docs/nostr-client-overview.md`.
