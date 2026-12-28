# The storage library comes with the page

- `tests/storage-own-library.test.mjs`: 8 passed, with the built file and a stand-in storage on the same machine. One of them stops an upload in the middle.
- The 14 requests bitvid uses, sent with the published 3.637.0 and with this file: the same requests and the same answers.
- `tests/my-videos-in-use.test.mjs`: 11 passed, one of them for a list that fails.
- Neighbouring storage tests and `npm run lint`: passed.
- Not tried with a real storage account.
