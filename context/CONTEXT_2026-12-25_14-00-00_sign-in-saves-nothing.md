# Signing in no longer changes your block list

Goal: the site's list of blocked accounts hides them by itself, so nobody's own block list needs a copy.
Touches `js/hiddenBySite.js` (new), `js/app.js`, `js/userBlocks.js`, the sign-in coordinator, people search, comments and messages.
