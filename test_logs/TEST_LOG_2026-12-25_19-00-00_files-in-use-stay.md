# A file stays while something uses it

- `tests/shared-files-stay.test.mjs`: 17 passed. `tests/delete-keeps-the-file.test.mjs`: 5 passed, one with the real My Videos pane: locked, then unlocked, with no video left. Each rule was switched off in turn, and a test fails without it.
- `tests/ui/edit-modal-storage-cleanup.test.mjs`: 3 passed; its save now carries a relay's answer.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
