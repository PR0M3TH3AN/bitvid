# A relay that doesn't answer hasn't refused

- nostr-tools gives up after 4.4 seconds and says "publish timed out". The check looked for "timeout", so it never matched, and silence was shown as a failure.
- "connection timed out" stays a failure: that relay was never reached, so nothing was sent.
- Only upload, edit and delete count silence as sent, because they say so (`silenceIsFine`).
- Lists count as saved only once a relay confirms them. Their code was written to count silence as saved, but with the library's real words that never happened. Mending the check alone would have switched it on, and a waiting block would have been forgotten. So nothing changes for lists.
- The three notes that send people to My Videos say that a file uploaded today is listed there tomorrow, because files from the last 24 hours aren't on that list.
