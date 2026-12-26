# The page follows a sign-out in BitLogin

- `tests/app/bitlogin-follower.test.mjs`: 17 passed.
- `tests/app/late-answers.test.mjs`: 5 passed.
- `tests/ui/account-cover.test.mjs`: 7 passed.
- `tests/edit-modal-upload-field.test.mjs`: 3 passed. The four other files for the upload and edit windows: passed.
- `tests/bitlogin-modal-integration.test.mjs`: 6 passed, one of them with the form this site carries.
- `tests/app/logout-clears-at-once.test.mjs`: 4 passed.
- `tests/e2e/follows-bitlogin.spec.ts`: new, five tests. Not run by hand; it runs in CI.
- `tests/auth-providers-bitlogin.test.mjs`: 7 passed. Nineteen neighbouring files (sign-in, lists, messages, profile window, signing queue): passed.
- `npm run lint`: passed.
- No real account was signed in for any of this.
