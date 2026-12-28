# Pictures are made ready before upload

- `tests/picture-to-publish.test.mjs`: 12 passed.
- Ten neighbouring files (upload and edit window, storage services, message attachments): passed.
- `tests/e2e/pictures-ready-before-upload.spec.ts`: new, five tests that read the bytes handed to the storage. Not run by hand; it runs in CI.
- `npm run lint`: passed.
- Not tried with a real storage account, nor in Safari.
