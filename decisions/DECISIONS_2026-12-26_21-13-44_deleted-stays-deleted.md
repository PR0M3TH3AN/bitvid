# A deleted video stays deleted

- Deletions are noticed where every relay's events already pass (`listCheck`), so lists, search, channel pages, history, links and the embed all know them without a question of their own.
- The "deleted" entry is no longer part of the Kind 5 request. A relay that followed the request removed the entry too, and had nothing left to say that the video is deleted.
- Lists ask with Kind 5 only. The newest entry by address is as large as the video, so it is asked for only for a link and for what the browser kept.
- Kind 5 for videos from other apps isn't asked for.
- `deleteAllVersions` waits for each relay once, up to 6 s, at the end, instead of up to 10 s for each request.
- "Deleted" is said only when no relay is missing. A relay that refuses counts as "gone" when it has no version of the video, asked by ID, author and address. That is for the words only: a file goes only once a relay has taken the deletion.
- The videos kept in the browser get a new name once more, because what is remembered about deletions has a new form.
- The sentences are for the account that deleted the video. After a sign-out or a change of account they go, and later answers aren't said.
- `deleted` in an event of another kind has no meaning for bitvid.
