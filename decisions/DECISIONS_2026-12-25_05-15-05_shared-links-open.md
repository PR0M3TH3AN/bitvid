# Shared links open the video

- **One reader for both forms.** `js/nostr/readVideoEvent.js` reads bitvid's own notes and NIP-71 videos. The lookup by id, the embedded player and the channel page use it. The channel page had this rule already; it moved.
- **An unreadable answer isn't kept,** neither in memory nor in storage. Ones stored by an earlier version are dropped on load.
- **Other apps' videos opened by a link aren't written to storage.** The live feed brings them on each visit, as before.
- **Two messages.** "Not allowed" only for deleted, blocked and adult videos; "couldn't be loaded" for everything else.
- **Adult and blocked videos stay closed on every way in,** the embedded player included (`js/app/heldBackVideo.js`). A `content-warning` tag without a reason counts: the reason is optional in NIP-36.
- **Chat cards follow the site's switch** `DEFAULT_WHITELIST_MODE_ENABLED`. If the block list can't be read, the general card is shown.
