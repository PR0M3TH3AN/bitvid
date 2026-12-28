# A video's versions are its author's own

All with exit code 0, by hand, with made-up accounts and a relay on this machine:

- At the last code: the 104 test files that touch these places, among them `tests/versions-by-author.test.mjs` (10, new).
- In the run before it: the other 44 test files around it. After that run two code files and one test changed, and these 44 weren't run again.
- `npm run lint` at the last code.
- Not tried: a real account, Firefox by hand. The browser tests run on GitHub.
