# My Videos asks every relay before it calls a file unused

Goal: a file that something of the person's still uses is never offered as "safe to remove".
Touches `js/ui/profileModal/MyVideosController.js`, `components/profile-modal.html`, `js/app/fileNotes.js`, the upload guide. Uses `findFilesInUse` from `js/services/sharedFiles.js`.
