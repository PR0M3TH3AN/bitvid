# My Videos asks every relay before it calls a file unused

Goal: a file that something of the person's still uses is never offered as "safe to remove".
It also shows all of the person's videos.
Touches `js/nostr/listPages.js` (new), `js/services/nostrService.js`, `js/storage/s3-multipart.js` and `js/services/r2ServiceHelpers.js` (the date of each file), `js/ui/profileModal/MyVideosController.js`, `js/ui/profileModalController.js`, `components/profile-modal.html`, `js/ui/confirmDialog.js`, `js/ui/usageNotice.js`, `css/tokens.css`, `css/tailwind.source.css`, `tailwind.config.cjs`, `js/app/fileNotes.js`, the upload guide. Uses `findFilesInUse` from `js/services/sharedFiles.js`.
