# What an account reads that isn't approved yet

- One sentence for all six places, kept in `js/accessWords.js`: "BitVid is invite-only for now. Ask for an invite below."
- A blocked account and a site that is locked for everybody but administrators keep their own sentences, because an invite helps in neither case.
- While a new key is made, "Need an invite?" stays under it. It was hidden there, so "below" would have pointed at nothing. The form asks for the public key that stands right above it.
- The help pages said that an account without approval can upload. It can't sign in, so they say that now.
- The form says "Everything you write here is public, your contact address too." above its first field, so it is read before anything is typed.
- Two browser test files get the approved list the way the live site does, signed and from a relay, instead of switching whitelist-only off. That an open site shows videos before the lists are there stays tested in `tests/first-list-early.test.mjs`.
