# One copy of the library in tests

- `tests/test-helpers/one-library.mjs` sets the page's own copy in every place the page takes it from. Eight tests that loaded that copy already use it now. Nothing in the page changes.
- The last test in `late-relay.test.mjs` asks which copy was in use, so a change back is seen at once.
