# Test log: signing out updates the page at once

- `node scripts/run-targeted-tests.mjs tests/app/logout-clears-at-once.test.mjs`: 3 passed. With the old code 2 of the 3 fail.
- `node scripts/run-targeted-tests.mjs tests/profile-modal-controller.test.mjs`: 30 passed. With the old code the three new ones fail.
- `node scripts/run-targeted-tests.mjs tests/app/login-defers-dms.test.mjs`: 3 passed.
- `npm run lint:file-size`, `lint:innerhtml`, `lint:pool-access`: exit 0.
- Not run before the commit: the browser tests, the full unit set.
