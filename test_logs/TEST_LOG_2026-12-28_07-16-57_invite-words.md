# What an account reads that isn't approved yet

All with exit code 0, with made-up keys and nothing sent from this machine:

- `tests/invite-words.test.mjs` (new, 9), `tests/login-modal-controller.test.mjs` (7, one new), `tests/auth-providers-bitlogin.test.mjs` (7), `tests/authService.test.mjs` (12), `tests/nostr-login-permissions.test.mjs` (9), `tests/bitlogin-modal-integration.test.mjs` (6), `tests/nostr/integration-remote-flow.test.mjs` (1).
- `npm run lint`, and the formatter over the files it covers.
- Looked at in a browser with the network blocked: refused with an extension at 1280, with a new key at 375, and the form opened from there.
- Not tried: a real extension, a real remote signer, a real BitLogin account. The other tests and the browser tests run on GitHub.
- After the form's line about being public: `tests/invite-words.test.mjs` (9), `tests/login-modal-controller.test.mjs` (7), `tests/start-without-other-servers.test.mjs` and the lint again. The form looked at in a browser at 375 and 1280.
- `tests/e2e/first-list-early.spec.ts` and `tests/e2e/usage-notice.spec.ts` failed on main as well since only approved creators are shown (four tests, in all three groups). They now have a made-up admin's signed list. Not run on this machine; the same visits were looked at in a browser with a stand-in relay: lists at once, lists on a relay that opens after 12 seconds.
