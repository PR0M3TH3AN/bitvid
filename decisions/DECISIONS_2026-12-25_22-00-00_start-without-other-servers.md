# bitvid starts without other servers

- `buffer` 6.0.3 comes with the page, built by `npm run build:buffer`, with its licence and those of the two packages inside it.
- The Nostr library is always `vendor/nostr-tools.bundle.min.js`, the same release (2.17.0) that was fetched from two other servers before. It was only the last resort, after waiting for them.
- The storage library (`@aws-sdk/client-s3` 3.637.0) is still fetched from esm.sh, but only when someone uses their own storage. A failed fetch is tried again at the next use.
- `cdn.jsdelivr.net` is out of the content rules. `esm.sh` stays on the main page for the storage library and is out of the embed page.
- An empty list used to say "Be the first to upload one!" also when no relay could be reached. Now it says that.
- That sentence waits until connecting has really failed: every relay has refused or given up, or fifteen seconds have passed without an answer. Until then the list keeps its waiting picture.
- A refused connection counted as a good one, so bitvid never tried again. Now it does (after 2, 4, 8, 16 and 32 seconds at most), and the open lists ask again as soon as a relay is there. The videos come without a reload.
