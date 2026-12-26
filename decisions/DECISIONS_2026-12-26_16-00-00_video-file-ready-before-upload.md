# A video that says where it was filmed

- MP4, MOV and their relatives only. Read are the box headers and the description, never the film.
- The file keeps its length and nothing in it moves. `©xyz` and `loci` in the user data become an empty `free` box, because zeros in `loci` would be a place too. Values under the `location` keys and in XMP become blanks; Apple's format allows no `free` box inside that list.
- It happens before the fingerprint, so torrent, storage name and Blossom's hash are of the file that is uploaded.
- "Keep it in" uploads the chosen file byte for byte, for people who also seed the original or want the place in. It can be switched back.
- A track of positions stays: taking it out is a bigger piece. bitvid asks before it uploads one, and then sends the file as it is. Whether an action camera's or a Sony camera's own track holds positions is read from its first and last stretch. Tracks where that can't be told are asked about with "may hold".
- Data behind the last box may be a camera's own, positions included. It isn't read; the window says that it couldn't check.
- An MP4 or MOV that can't be followed is uploaded as it is, with one line.
- Switching starts the upload again, so an upload can now be stopped, at the storage too. Closing a window uses the same stop.
- An upload that was finished before switching stays in the storage. It isn't deleted by itself, because the same file may belong to another video.
- Two unused helpers in the upload window went; the shared uploader has had them for a while.
- An uploaded picture is called "picture". A profile picture and a banner also get the time into their address, because one address would mean one picture, kept by browsers for a year.
- The numbers of a Sony track's position fields are not in a published specification we could find, only in two public readers (ExifTool, telemetry-parser). So the window says "may hold", and only when a latitude or longitude really stands there.
- Choosing another file stops one still on its way at once, before any question, so no bar of the old one stands under the question. A finished upload stays until the next one begins. Length and size are read only from a film that is uploaded.
