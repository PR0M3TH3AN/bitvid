# A file stays while something uses it

- `tests/shared-files-stay.test.mjs`: 12 passed. Eleven rules were switched off in turn, and a test fails without each.
- `tests/ui/edit-modal-storage-cleanup.test.mjs`: 3 passed; its save now carries a relay's answer.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
