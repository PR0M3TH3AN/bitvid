# Two small mends around a deleted video, and small things beside them

Each alone, exit code 0:
- `tests/deleted-stays-deleted.test.mjs` (13, one new), `tests/sentence-stays.test.mjs` (new, 3), `tests/unit/notificationController.test.mjs` (7), `tests/nostr-delete-flow.test.mjs` (4), `tests/delete-publishes-to-write-relays.test.mjs` (3), `tests/nostr/client.test.mjs` (13), `tests/nostr/revert-video-dtag.test.mjs` (2), `tests/embed-deleted.test.mjs`
- Without the mends: the new deletion test fails, and two of the three about the sentence.
- `tests/forms-are-public.test.mjs` (new, 4), `tests/login-modal-controller.test.mjs`, `npm run lint`
- Looked at in a browser with the network blocked: the sentence at 375 and 1280, the new keys at 375 in the light and the dark look, the forms for an appeal and a bug at 375.
- After main was joined, `list-after-change` was red: it still expected an error when every relay refuses. Looked at that case first: the video stays, nothing is marked as deleted, the uploaded file is left alone and the message names who refused. The test asks for that now.
- `silent-is-not-refused` was red for the same reason. Its stand-in relay refused the deletion and at the same time said that it doesn't have the video; then the page rightly calls it deleted. The relay holds the video now, as a real one does, and the page says who refused. The other case has a test of its own: the uploaded file stays.
