# How tips work

These are the terms for sending and receiving tips on bitvid. Tips are paid in bitcoin over the Lightning network and are also called zaps.

## Who gets what

| | Share of the tip |
|---|---|
| The creator | 92% |
| bitvid | 8% |

For example, on a tip of 1,000 sats the creator gets 920 sats and bitvid gets 80 sats. Shares are rounded to whole sats, and the odd sat goes to the creator.

The tip window shows both amounts before you press Send.

## How the payment moves

- A tip is two payments from your own wallet: one to the creator's Lightning address and one to bitvid's.
- The creator is paid first. If that payment fails, bitvid's share is not sent.
- bitvid never holds the creator's share, and can't move it, return it or pay it out later.
- Your wallet may charge a small network fee on top.

## When bitvid gets the whole amount

Only in these two cases, and you are told first:

- You use **Tip bitvid** in the menu.
- The channel is paid at bitvid's own Lightning address. The tip window says so before you send.

If a creator has no Lightning address, you can't tip them on bitvid. Nothing is paid, and the tip does not go to bitvid instead.

## Before you send

- A tip is a gift. It doesn't buy a video, a service or any rights.
- Bitcoin payments can't be reversed. Check the amount before you press Send. bitvid can't return the creator's share; ask the creator.
- Tips can be public. The amount, your Nostr identity and any note you add may be visible to anyone.
- You must be 18 or older to send or receive tips.
- If you receive tips, any tax owed on them is yours to handle.

## If something goes wrong

If only part of a tip was sent, the tip window shows which part is left, and pressing Send again pays only that part. If you press "Don't send the rest", the form is free for a new tip.

If your wallet doesn't answer, a payment may have gone through all the same. bitvid asks your wallet about it where it can. If that stays unclear, the tip window says so: look in your wallet first. Pressing Send again then uses the same invoice, which can be paid only once. After it has expired, bitvid asks you before it sends that part again.

For anything else, reach us through the [official links](#view=docs&doc=links).
