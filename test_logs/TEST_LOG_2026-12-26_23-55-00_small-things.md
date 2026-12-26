# Small things on a first visit, at a lock, at a tip and at an upload

All with exit code 0, by hand, with made-up data, a stand-in wallet, stand-in relays and a stand-in storage:

- 81 test files. New: `tests/first-visit.test.mjs` (6) and `tests/ask-every-relay.test.mjs` (4). `tests/ui/upload-and-bitlogin.test.mjs` has one that says nothing goes out while the question about the places stands.
- `npm run build:css` and `npm run lint`.
- Looked at in a browser at 340, 375 and 1280.
- Not tried: a real wallet, a real payment, a real BitLogin lock, Firefox by hand. The browser tests run on GitHub.
- After the formatter broke one `padding` over lines: the built CSS says the same, apart from line breaks, and the formatter has nothing left to change.
