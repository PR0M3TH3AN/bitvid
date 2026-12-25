# bitvid asks before it starts a new list

- `tests/lists-not-replaced.test.mjs`: 25 passed. Each rule was switched off in turn, and its tests fail without it.
- `tests/hashtag-preferences.test.mjs`: 14 passed. The file now reports a failed test with its exit code.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests, with the new `tests/e2e/first-list-question.spec.ts`, are left to CI.
