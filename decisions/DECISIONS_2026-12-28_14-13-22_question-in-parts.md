# A question with several parts ends when the relays have answered

- bitvid tells the library how many relays it asks, in `js/nostr/toolkit.js`. It's still one question to each relay.
- A relay that doesn't answer gets 4.4 seconds, like in every question with one part. Until now it was seven for a question with several.
- What a quick relay sends still reaches the page at once wherever the page listens while the question runs. Where it waits for the whole answer, a silent relay still holds it up.
