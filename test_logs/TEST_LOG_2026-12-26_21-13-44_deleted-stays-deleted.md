# A deleted video stays deleted

By hand, with made-up accounts and relays on this machine:

- `npm run lint` and the test files that touch the page's delete, the deletions, the sign-out and the relays' answers: 72 files, exit code 0. Two of them were changed after a first run in which one was red (its made-up relay refused too early) and ran again. Among them: `tests/deleted-stays-deleted.test.mjs` (12, new) and `tests/embed-deleted.test.mjs` (2, new).
- In an earlier run: 175 test files. The ones not among the 72 weren't run again after the last changes.
- Looked at in a browser with made-up videos, one relay with the old version and one with the deletion: the list, a link, the embed, and the words after "Delete" at 360 pixels.
- Not tried: a real account, Firefox by hand. The browser tests run on GitHub.
