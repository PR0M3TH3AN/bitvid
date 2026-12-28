# A blocked account stays hidden

On this machine, each file alone, exit code 0:
- `tests/blocked-stays-hidden.test.mjs` (new, 22): really signed lists from relays on this machine, both lists in both orders, blocking, unblocking and approving, also when only a part gets through
- `tests/admin-list-store.test.mjs`, `access-control-canaccess` (4), `hidden-by-site` (8), `first-list-early` (27), `more-menu-controller` (9), `profile-modal-controller` (31), `admin-event-blacklist` (9), `admin-list-batched-fetch` (5), `kids-approved-only` (5), `most-zapped-source` (3), `nip71-ingest-service` (15), `moderation-service` (5), `og-renderer` (27), `app/channel-profile-moderation` (6), `submission-facade` (10), `submission-service` (11), `video-menu-renderers` (11), `ui/components/videoMenuRenderers` (11)
- `npm run lint`

Looked at in a browser with the network blocked, 375 wide: the list and the page of a blocked account. The buttons weren't pressed in a browser. No browser test files were run here.
