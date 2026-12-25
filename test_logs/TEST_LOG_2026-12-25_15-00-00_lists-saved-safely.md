# bitvid asks before it starts a new list

- `tests/lists-not-replaced.test.mjs`: 28 passed. Each rule was switched off in turn, and its tests fail without it.
- `tests/hashtag-preferences.test.mjs`: 14 passed. A failed test in this file now ends it with 1, through `tests/test-helpers/end-with-result.mjs` (its own test: `tests/end-with-result.test.mjs`).
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests, with the new `tests/e2e/first-list-question.spec.ts`, are left to CI.
