# Send again pays only what is still open

- What is open of a tip is forgotten only when nothing of it was paid. The wallet's limit and another amount don't change that. If nothing was paid, another amount begins a new tip.
- It is kept in memory for the account and the video (its author and root id) or channel, so closing the form or opening another video doesn't lose it. A reload does.
- After a payment without an answer the wallet is asked about that invoice (`lookup_invoice`, NIP-47), up to three times while it says "pending". "settled" is paid; "failed" and "expired" are not paid. Everything else is unknown, "NOT_FOUND" too: the wallet may not have got to it yet.
- An error of the wallet's own is treated the same, unless its code says that it refused before paying.
- The next Send uses the same invoice while it is valid. "Already paid" is then a success, but only for an invoice that was sent before.
- While a part is open the form shows that part, locked, with "Send" and "Don't send the rest". Otherwise somebody types one amount and another goes out. "Don't send" in the question lets go of it too.
- When the invoice is over, a new one needs a press of its own. An invoice that expired without an answer may still have been paid.
- While the creator's part is unknown, bitvid's isn't sent.
- One tip at a time for each video or channel, also when its form was closed and opened again.
- Closing a wallet connection takes its listeners away first, so its late "close" can't end the next connection. After a payment without an answer the next one opens a new connection.
- An unknown payment isn't added to the budget that this browser counts. The wallet's own limit counts it.
- The tip forms stay on the page when they grow, and scroll when they are higher than it (`stayInView` in `js/ui/overlay/popoverEngine.js`).
