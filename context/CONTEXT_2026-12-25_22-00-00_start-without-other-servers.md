# bitvid starts without other servers

Goal: opening the page loads code only from bitvid itself. If a server for code packages is down, bitvid still starts.

Touches: `js/bufferPolyfill.js`, `js/nostrToolsBootstrap.js`, `js/storage/s3-client.js`, `js/services/r2Service.js`, `js/services/r2ServiceHelpers.js`, `js/app/feedCoordinator.js`, `js/services/nostrService.js`, `js/nostr/client.js`, `js/nostr/managers/ConnectionManager.js`, `js/ui/views/VideoListView.js`, `components/iframe_forms/`, `index.html`, `embed.html`, `vendor/buffer.bundle.min.js`, `scripts/build-buffer.mjs`.
