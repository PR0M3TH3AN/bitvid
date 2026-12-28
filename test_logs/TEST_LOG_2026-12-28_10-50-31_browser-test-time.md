# Browser tests that run out of time

- `npm run lint`: exit code 0. `npx playwright test tests/e2e --list`: all 444 tests load.
- `helpers/openPage.ts`, tried in Node with a stand-in for the browser and a short limit: opens at once, opens the second time, never opens, fails with a fault of its own, fails too late.
- In Chromium and Firefox at the same time on one machine, each with its own `PLAYWRIGHT_PORT`: `block-buttons`, `agent-testability` and `repro_issue`. Chromium 13 of 13. The Firefox runs were cut off before the end, with nothing red: ten times the empty page didn't open, and the next one did. That was with a limit of 15 seconds and two tries.
- `scripts/agent/simple-relay.mjs`, tried in Node: two at once get four different ports and hold their own events; a named port works as before; a taken one says `EADDRINUSE`.
- `usage-notice` in Chromium together with the change that fills the list reliably: 10 of 10, five at each size, one after another. Firefox not yet.
