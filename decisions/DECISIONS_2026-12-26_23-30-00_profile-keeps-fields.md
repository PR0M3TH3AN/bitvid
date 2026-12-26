# Editing a profile keeps everything that wasn't changed

- The form is filled from the newest signed profile the relays have, not from the browser's copy, which holds only what bitvid shows.
- Fields and tags the form doesn't know are sent again as they were written, character by character.
- It is read once more right before signing. If another app changed the same field, nothing is saved: the form says what it is now, keeps what was typed, and a second press saves that.
- Save is grey until the profile is read and while nothing is changed.
- No profile found: somebody new just writes one. An account the relays know from before is asked first. A relay that was silent isn't written to then, because it may still hold an older one.
- Only the account's own signer signs a profile. Without it nothing is sent.
- An emptied field is left out.
