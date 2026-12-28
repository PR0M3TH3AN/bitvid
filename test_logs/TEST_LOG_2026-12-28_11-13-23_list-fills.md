# The list of videos fills reliably

- `tests/list-fills.test.mjs`: six steps, with relays on this machine and made-up accounts. Four rounds, exit code 0 each. Without the change all six steps fail in each of four rounds; with only one of its two parts at least four fail.
- Each file alone, exit code 0: `late-relay`, `list-after-change`, `first-list-early`, `first-visit`, `storage-feed-lifecycle`, `kids-approved-only`, `start-without-other-servers`, `versions-by-author`, `nostr-service-access-control-ready`, `nostr-service-access-control`, `nostr-service-live-feed-notification`, `services/nostr-service`, `app/feedCoordinator`, `app/feedCoordinatorWatchHistoryRefresh`, `admin-event-blacklist`.
- In a browser, with a stand-in relay whose lists come after eight seconds and whose videos take one second: the videos stand one second after the lists, under the heading that was open. On the next visit they stand at once.
- `npm run lint`: exit code 0.
