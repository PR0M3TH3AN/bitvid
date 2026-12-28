# Links to videos from other Nostr apps

- `videoFromEvent` picks the reader by the event's kind. The look-up of one video and the embed both use it; other apps' kinds go through the first page's adapter.
- The lists are asked as before, and only after the event could be read. An event with nothing to play says so and never reaches the lists.
- Such an event isn't kept. One kept by an earlier version is read again, and what comes out replaces it.
- An embed leaves out what another app marks as sensitive while `ALLOW_NSFW_CONTENT` is off, as a direct link does.
- The copy bitvid itself puts into other apps is still skipped: the video itself has its own link.
