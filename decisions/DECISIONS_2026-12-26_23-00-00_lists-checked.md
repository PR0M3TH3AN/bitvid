# Lists are checked before they count

- The check sits where every relay's answers come in, so no reader of a list can forget it. A list that doesn't pass counts as not there, and another relay's copy is used.
- Checked: the admins' lists, community lists, subscriptions, blocks, topics, follows, relay lists and file servers. They are few, so it costs next to nothing.
- Mute lists are checked for the accounts whose own list is fetched. Those of many other people arrive at once and are left for a piece of their own, together with videos and profiles.
- The admins' lists that a browser kept from before still hide what they name, but don't count as read, and nothing of such a copy is left once the block list has been read. The next visit reads them once more, like a first visit.
- A person's own lists that a browser kept stay as they are. Forgetting their date would let an older copy from a slow relay replace a newer one.
- The browser keeps the date of each of the admins' lists. An older copy from another relay doesn't replace a newer one, the same or a newer one does.
- One question to several relays takes each event once, by its id, and counts it before the copy is checked. An id with a refused copy may therefore come again, so that the next relay's genuine one is taken.
