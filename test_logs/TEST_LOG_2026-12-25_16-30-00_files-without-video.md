# Files without a video are deleted one at a time

- `tests/my-videos-files-without-video.test.mjs`: 3 passed, with the real pane and its question box. With the old page it fails.
- `tests/my-videos-bulk-orphan-delete.test.mjs` tested the button for all files and went with it.
- The other My Videos tests and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI.
