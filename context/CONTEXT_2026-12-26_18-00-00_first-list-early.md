# The first list doesn't wait for the slowest relay

Goal: the view stands at once, and the first videos come as soon as they may be shown.

Touches: `js/app/openListsEarly.js` (new), `js/app.js`, `js/index.js`, `js/hashChangeHandler.js`, `js/accessControl.js`, `js/adminListStore.js`, `js/nostr/client.js`, `js/nostr/managers/ConnectionManager.js`, `js/ui/views/VideoListView.js`, `js/app/playbackCoordinator.js`, `js/services/trustBootstrap.js`, `js/services/moderationService.js`, `js/nostr/subscriptionManager.js`, `docs/nostr-client-overview.md`, `CHANGELOG.md`.
