# What goes out under your name

On this machine, each file alone, exit code 0, before the last changes (a minute to sign, answers without a name, the sentence once per press): `tests/own-account-signs.test.mjs` (30), `view-counter`, `nostr-send-direct-message`, `nip17-send-gift-wrap`, `dm-controller-delegations`, `nostr/dm-direct-message-flow`, `profile-modal-controller`, `npm run lint`. About 55 more files near the change had passed in the run before that.

After the last changes: `npm run lint`, exit code 0. `tests/own-account-signs.test.mjs` has three new tests. No test files were run here again before the push; the pull request runs them.

Pressed in a browser with a made-up extension and a stand-in relay on the same machine: hiding a creator and publishing a video while the extension is on another account, again after switching back, and a declined signature.

The pull request's first run found one browser test that still expected the page's own key for somebody who is signed in: `tests/e2e/nostr-runtime-coverage.spec.ts`. It now expects a refusal, with nothing signed and nothing sent, and that a visitor's repost still goes out. The file passed on this machine in Chromium and Firefox, 10 of 10. No other browser test files were run here.
