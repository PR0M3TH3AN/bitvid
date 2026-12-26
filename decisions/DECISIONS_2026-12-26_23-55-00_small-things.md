# Small things on a first visit, at a lock, at a tip and at an upload

- "Loading videos…" appears only after four seconds. The update notice waits while a window is open.
- At the wallet's limit the form says "The creator was paid." only when that is known. The question before a second payment names the sats of each part that is open.
- While BitLogin is locked, the sign-in window shows only BitLogin's own form. It has its own way to sign out, so there is no second button for that.
- The reason of a sign-out is named only when BitLogin gave it: too many wrong tries.
- The question about the places in a film is asked before anything goes out, neither to a storage nor as a torrent. "Choose another video" opens the file chooser in the same press, because browsers allow it only then.
- A field has its red frame after a form was sent or the field was left wrong (`:user-invalid`), in every form that uses `.form-control`.
- Relays are asked eight at a time, connected ones first. When the first eight all stay silent, the answer takes longer than before.
- A profile that isn't genuine is left out where lists are (`js/nostr/listCheck.js`).
- In the edit window a picture and a film each have their own "this is the newest", so choosing one doesn't drop the other.
