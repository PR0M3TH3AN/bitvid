# A deleted or edited video shows at once

- `tests/list-after-change.test.mjs`: 12 passed, with a relay that takes everything and never answers. Each part was switched off in turn, and its test fails without it.
- Neighbouring files and `npm run lint`: pass.
- The full unit set and the browser tests are left to CI. The delete test in `tests/e2e/video-upload-publish-lifecycle.spec.ts` now gives the card 5 seconds instead of 30.
