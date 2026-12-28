# A video's versions are its author's own

- One helper, `videoKey(video)`: author and `videoRootId`, or the video's own id when it has none. `getActiveKey` uses it, and `nostrService` no longer has a second `getActiveKey` of its own.
- A `deleted` entry is about its author's own video.
- Watch history, saved lists, tips, view counts and "Show in other apps" already name the author or one exact event. They stay as they are.
- Comments name the root and the author. They stay as they are.
- Nothing that bitvid saves for a person has only the number, so nothing had to be guessed.
- The kept videos (at most ten minutes old) get a new name, because they were kept by the number alone. The older ones go.
