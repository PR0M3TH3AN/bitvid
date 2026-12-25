# Shared links open the video

- New `tests/shared-link-opens-video.test.mjs`: 10 of 14 fail on main 4b5bea34, all 14 pass with the change.
- `node scripts/run-targeted-tests.mjs` on shared-link-opens-video, held-back-video (new), og-handler (new), og-renderer, nip71-ingest-adapter, channel-profile-videos, share-url-pointer, fleet-playback-fallback, nostr/client, nostr/eventsCacheStore, nostr/edit-video-dtag, nostr/revert-video-dtag: pass.
- `npm run lint`: pass.
- New `tests/e2e/shared-link.spec.ts`, the full unit set and the other browser tests are left to CI.
