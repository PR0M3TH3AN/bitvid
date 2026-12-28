// js/app/fileNotes.js
//
// What the page says after "Delete All" when the video's file is still in the
// person's storage. (That no relay has taken the delete is said already.)

export const FILE_NOTES = {
  shared: "Another of your videos uses the same file, so it stays in your storage.",
  unsure:
    "bitvid couldn't check whether another of your videos uses the same file, so it's still in your storage. You can remove it under My Videos. If you uploaded it today, it's listed there tomorrow.",
  locked:
    "The video is deleted, but its file is still in your storage, because that's locked. Unlock it, then remove the file under My Videos. If you uploaded it today, it's listed there tomorrow.",
  failed:
    "The video is deleted, but its file couldn't be removed from your storage. You can remove it under My Videos. If you uploaded it today, it's listed there tomorrow.",
};
