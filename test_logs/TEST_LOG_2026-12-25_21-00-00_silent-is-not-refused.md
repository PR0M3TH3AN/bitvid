# A relay that doesn't answer hasn't refused

- `tests/silent-is-not-refused.test.mjs`: 6 passed, with the page's own library file and a relay on the same machine. Before the change the three "never answers" tests fail.
- `tests/lists-not-replaced.test.mjs`: 30 passed, two of them new.
- Each rule was switched off in turn, and a test fails without it.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
