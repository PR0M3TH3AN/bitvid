# The page follows a sign-out in BitLogin

- `tests/app/bitlogin-follower.test.mjs`: 17 passed.
- `tests/app/late-answers.test.mjs`: 5 passed.
- `tests/ui/account-cover.test.mjs`: 7 passed.
- `tests/edit-modal-upload-field.test.mjs`: 3 passed. The four other files for the upload and edit windows: passed.
- `tests/bitlogin-modal-integration.test.mjs`: 6 passed, one of them with the form this site carries.
- `tests/app/logout-clears-at-once.test.mjs`: 4 passed.
- `tests/e2e/follows-bitlogin.spec.ts`: new, eight tests. First run in a real browser: six passed; the line after a sign-out could hardly be read on light and is solid now, and one test asked for a cover without saying which.
- `tests/auth-providers-bitlogin.test.mjs`: 7 passed. Nineteen neighbouring files (sign-in, lists, messages, profile window, signing queue): passed.
- `npm run lint`: passed.
- No real account was signed in for any of this.
- `tests/ui/upload-and-bitlogin.test.mjs`: 3 passed, through the real upload window: published, locked on the way, signed out on the way. The same three are in `tests/e2e/follows-bitlogin.spec.ts`.
- `tests/notice-colours.test.mjs`: 9 passed, solid ground and a contrast of at least 4.5 for four kinds of notice, light and dark. With the old colours five fail. Looked at in a browser pane at 375, light and dark.
