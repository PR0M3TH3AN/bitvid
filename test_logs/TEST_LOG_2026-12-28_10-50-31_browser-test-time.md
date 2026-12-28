# Browser tests that run out of time

- `npm run lint`: exit code 0. `npx playwright test tests/e2e --list`: all 444 tests load.
- `helpers/openPage.ts`, tried in Node with a stand-in for the browser and a short limit: opens at once, opens the second time, never opens, fails with a fault of its own, fails too late.
- Not run in a browser yet, neither this test nor the others that use the helper.
