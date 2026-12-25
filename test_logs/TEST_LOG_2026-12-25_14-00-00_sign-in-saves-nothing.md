# Signing in no longer changes your block list

- `tests/hidden-by-site.test.mjs`: 8 passed. `tests/app/login-defers-dms.test.mjs`: 4 passed; its new test fails without the change.
- Thirteen neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests, with the new `tests/e2e/hidden-by-site.spec.ts`, are left to CI.
