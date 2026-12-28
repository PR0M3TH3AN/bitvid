# A video that says where it was filmed

- `tests/video-place.test.mjs`: 19 passed, with files made up box by box.
- Neighbouring files (upload and edit window, storage services, pictures): passed.
- `tests/e2e/video-file-ready-before-upload.spec.ts`: new, five tests with pictures, one of them plays a film. Not run by hand; it runs in CI.
- `npm run lint`: passed.
- Not tried with a real storage account, a file of several GB, or in Safari.
- `tests/ui/uploadModal-reset.test.mjs`: 5 passed. New: another file while one is uploading, and whose length and size are published.
