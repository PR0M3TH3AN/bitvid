# A file stays while something uses it

- Every write relay of the person is asked for their videos and profile, and the page's own copy is added. Only the newest version at an address counts. When one relay doesn't answer, the file stays: a removed file can't be brought back.
- A relay may give fewer entries than it is asked for, so each one is asked again until it has nothing older. That ends after 40 pages with videos on them or 45 seconds, and then the file stays. Entries left behind after deletes don't count towards the pages.
- A match is the file's path in the storage without its ending, whatever address stands in front of it: a storage can have had another address when an older video was put up. Magnet links, media tags and descriptions are searched too. An entry that can't be read counts as "not sure". bitvid never seals an address, but until October 2025 it wrote a private video's magnet link backwards; those are read too.
- Files on a Blossom server stay after an edit, as they already did after "Delete All". Their address is the same in every app, and bitvid sees only its own entries.
- After "Delete All" the page says when a file stays, and why, also when the removal failed or storage is locked. The notice about locked storage was cleared as soon as it was shown; it now stays for twelve seconds.
- The check runs after the page has said that the change is saved, so nobody waits for it.
