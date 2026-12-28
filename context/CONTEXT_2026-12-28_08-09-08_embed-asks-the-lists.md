# An embedded video follows the site's lists

- The embed plays what a direct link on the site plays. For anything else the frame holds one line: "This video isn't available on BitVid."
- Files: `js/embedAccess.js` (new), `js/embed.js`, `tests/embed-asks-the-lists.test.mjs` (new), `tests/e2e/never-shown.spec.ts` (the line's words), `tests/e2e/repro_issue.spec.ts` (an approved creator of its own, and it now checks that the player has the video), `README.md`, `docs/embed-notes.md`.
