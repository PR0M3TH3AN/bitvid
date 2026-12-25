# Test log: subscriptions that couldn't be read

- `node scripts/run-targeted-tests.mjs tests/subscriptions-not-lost.test.mjs`: 8 passed. Without the change 5 of them fail.
- `subscriptions-manager` 18, `subscriptions-feed`, `subscription-publish-timeout`, `profile-modal-controller` 30: exit 0.
- `npm run lint`: exit 0.
- Not run before the commit: the browser tests, the full unit set.
