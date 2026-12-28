# Test log: usage totals

- `node scripts/run-targeted-tests.mjs tests/usage-totals.test.mjs`: 7 passed. With the old card check the new card test fails.
- `node scripts/run-targeted-tests.mjs tests/usage-notice.test.mjs`: 15 passed.
- `npm run lint`: exit 0.
- Not run before the commit: the browser tests (with the new `tests/e2e/usage-notice.spec.ts`), the full unit set.
