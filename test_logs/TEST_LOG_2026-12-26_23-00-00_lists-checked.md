# Lists are checked before they count

- `tests/first-list-early.test.mjs`: 26 passed, four of them new: wrong lists beside the real one on another relay, only wrong lists, a person's own four kinds of lists, and an older copy on another relay. The admins' lists in it are signed by an account made up for tests (`tests/test-helpers/made-up-admin.mjs`).
- `tests/e2e/first-list-early.spec.ts`: its relay also holds a newer list that the admin didn't sign. Not run by hand; it runs in CI.
- 79 neighbouring files and `npm run lint`: passed.
