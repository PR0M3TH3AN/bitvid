# An embedded video follows the site's lists

On this machine, each file alone, exit code 0:
- `tests/embed-asks-the-lists.test.mjs` (new, 7): really signed lists from a relay on this machine.
- `tests/embed-deleted.test.mjs`, `start-without-other-servers` (10), `csp-policy` (4), `never-shown` (11), `og-renderer` (27)
- `npm run lint`

Looked at in a browser with the network blocked: three embeds on a white page, 375 wide, with lists that come at once, after eight seconds and not at all. No browser test files were run here.
