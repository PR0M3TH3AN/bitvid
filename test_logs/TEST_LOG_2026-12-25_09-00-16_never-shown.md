# A built-in list of accounts and file hosts that are never shown

- `node scripts/run-targeted-tests.mjs tests/never-shown.test.mjs`: 11 passed. Names are made up.
- Neighbouring reader, cache, preview, attachment and access tests, and `npm run lint`: pass.
- The full unit set and the browser tests, with the new `tests/e2e/never-shown.spec.ts`, are left to CI.
