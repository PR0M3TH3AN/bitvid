# My Videos asks every relay before it calls a file unused

- `tests/my-videos-in-use.test.mjs`: 10 passed, with the real pane. `tests/storage-listing-dates.test.mjs`: 1 passed. Each rule was switched off in turn, and a test fails without it.
- `tests/e2e/my-videos-files.spec.ts`: new, with three pictures at phone width. Not run by hand; it runs in CI.
- `tests/profile-modal-controller.test.mjs`: 31 passed. The new test for the menu fails without the change.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
