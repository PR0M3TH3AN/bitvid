# Decisions: usage totals

- A feed counts when any of its cards is in sight. All other conditions stay: no dialogs, no private pages, no Kids feed, no address with a search.
- When the browser asks sites not to count, the line beside the checkbox comes from the script. Only the visitor's own press turns counting on there.
- No new kinds of counts: bitvid still sends a view after 10 and 30 visible seconds, and nothing else.
- The line stands in the page's own flow (`js/ui/usageNotice.js`): above a public list, or under the playing video for somebody who came by a link. It covers no video and no button.
- It has its place before the cards or the player come. After an answer the place stays empty until the next view or until the player closes, so nothing on the screen moves.
- It counts as shown after five seconds in view, at once on "OK", or when somebody turns counting on beside the full text. Whoever leaves sooner sees it again.
- No line for people who switched counting off or whose browser asks sites not to count. Time under another dialog doesn't count.
- beta.bitvid.network counts together with bitvid-beta.vercel.app. The Netlify copy doesn't count.
