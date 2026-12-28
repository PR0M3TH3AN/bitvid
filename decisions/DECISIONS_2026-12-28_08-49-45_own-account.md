# Each account's own lists

- One check for every signer, where they are registered (`js/nostrClientRegistry.js`, `js/nostr/ownAccount.js`), so lists, videos, comments and messages all go through it.
- An extension is asked for its account before something is encrypted. A remote signer isn't, since each question there is a message over a relay; what it signs is checked.
- The reason is shown as it happens, and until the next press, for five seconds at most, in place of a general "try again".
- A list that can't be opened keeps the people hidden who were hidden before in this visit. What is added then waits on this device, as it already did while a relay is silent.
- What a signer sends back is compared with what was asked for: kind, content and tags.
- What somebody publishes as themselves is signed by them. The page's own key is for what isn't tied to an account.
- If an extension has to be found first, as after a reload, that happens with the press. Only a press tells the person that it is on another account; looking in the background doesn't.
- If a list can't be saved, the extension is asked whether its account is the reason, so the person reads that and not only "try again".
- After a "no" the person reads what happened: they declined, or the signer didn't answer. "Nothing was published" stands only where the first signature failed, so nothing was sent.
- View counts and the outer envelope of a private message still use a fresh key each. Neither is meant to carry a name.
- One press asks an extension for its account once, however many things it seals.
- There is a minute to sign what somebody pressed, with a remote signer too, and 20 seconds for work in the background. After that the signer isn't asked again by itself: the first question may still be open.
- An answer without an account's name, or without a part that was asked for, isn't used.
- The sentence about the other account comes once per press, however often work in the background is refused.
