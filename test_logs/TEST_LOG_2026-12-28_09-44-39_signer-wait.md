# Waiting for a signer on another device

`npm run lint`: exit code 0. In a browser at 375 wide, with an answer that comes late: after three seconds the page says "Waiting for your signer. Confirm it there.", and the line goes with the answer.

`tests/own-account-signs.test.mjs` has two new tests for it. On this machine, each file alone, exit code 0: that file, `nip46-signer-lifecycle`, `nostr/nip46Connector`, `nostr/integration-remote-flow`, `nostr/adapters`, `nostr/nip46Client.test.js`, `watch-history-records-under-login`, `watch-history-partial-accept`, `watch-history-dedup`, `ui/engagement-controller`, `ui/popoverEngine`, `app/channel-profile-moderation`, `services/moderation-action-controller`, `unit/notificationController`. No real signer was used.
