# The first list doesn't wait for the slowest relay

- The admins' lists go before speed, for five seconds. A page that stays empty because one relay sleeps would be worse. After that bitvid goes on asking, and what is blocked goes from the page.
- A list is read when a relay had it: its own event counts, not its length. Every relay connected by then is heard first.
- If every relay has answered and none has the lists, nobody is left to ask, and the videos come at once.
- "Nothing" isn't kept for the next visit. An empty copy from an older version doesn't count. What was read once stays when nobody has the lists later.
- A site without a block list waits a moment at each visit. An empty published block list avoids that.
- Somebody who is signed in waits as before: their own lists come with the whole start. So do pages that aren't lists, and links to a video. A link doesn't open over a video chosen meanwhile.
- The view may come early for everybody, because it shows no video.
- What listens for deleted, edited and muted videos is attached before the first card.
- A relay that opens after its question gave up is asked again.
- In the first 30 seconds videos from late relays join behind the cards on the screen. After that, and for any other change, the usual order holds. Trending still puts itself in order when view counts arrive.
- Playing a card from the list doesn't wait for the lists again; the card went through them as far as they are known.
- Reports are asked relay by relay, and a list waits for the connected ones only. A report that comes later still reaches the cards on the screen, as a new one does. On a later visit the kept cards are there before any relay is: they wait for the first relay that answers, one second at most.
- Each of the admins' lists counts by itself. One that no relay had this time stays as the browser kept it, and the others are taken as new. A list that is there and empty counts as empty.
