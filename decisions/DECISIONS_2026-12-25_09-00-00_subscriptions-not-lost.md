# Decisions: subscriptions that couldn't be read

- The page says "Couldn't get your subscriptions. They aren't lost." with a "Try again" button. "No subscriptions found." stays for people who have none.
- A change is refused, with the same words, until the list was read. The words and the check live in `js/subscriptionsNotLoaded.js`.
- After a list was found but not read, an empty answer doesn't turn it into an empty list.
