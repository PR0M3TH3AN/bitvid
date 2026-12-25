# bitvid asks before it starts a new list

- One rule for the three lists, described in `docs/nostr-event-schemas.md`.
- The question comes only when some relays answered and others didn't. When none answers there is nowhere to save to, so bitvid says "Couldn't save that. Try again."
- Somebody new isn't asked: at least two relays answered and hold nothing by the account except what this visit sent. That is a request of its own, because a relay may refuse one that names no kinds.
- Closing the question is neither yes nor no: nothing is saved.
- Relays that were silent when a list was started aren't written to until they have answered. That is what makes putting an older list together with the new one possible.
- Somebody whose list is kept from an earlier visit isn't asked: there was one. What was only just blocked on this device doesn't count as such a list.
- A copy kept from an earlier visit isn't saved until a relay shows the list or all have answered.
- Muted words, topics and threads that other apps put into the block list stay in it.
- A press shows at once ("Subscribing…", "Saving…") and can't be made twice while the relays are asked.
- Every way to save topics goes through the check, also the topics page in the profile.
