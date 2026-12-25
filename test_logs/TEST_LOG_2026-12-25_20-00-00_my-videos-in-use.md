# My Videos asks every relay before it calls a file unused

- `tests/my-videos-in-use.test.mjs`: 9 passed, with the real pane. `tests/storage-listing-dates.test.mjs`: 1 passed. Each rule was switched off in turn, and a test fails without it.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
