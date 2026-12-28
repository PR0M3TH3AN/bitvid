# Test log: zap counting

| Command | Result |
| --- | --- |
| `node --test tests/zap-receipt-check.test.mjs` | written first and red without the change; exit 0 with it, 14 passed |
| `tests/zap-totals`, `video-card-zap-totals`, `modal-coordinator-zap-badge`, `zap-time-series-chart` | exit 0: 13, 1, 1 and 5 passed |
| `tests/view-count-chart`, `zap-tally-verify`, `zap-receipt-pool` | exit 0 |
| 8 broken variants of the reader and the totals | each fails at least one test |
| `npm run lint` | exit 0 |

Cost of the signature checks (Node 22, the shipped `vendor/nostr-tools.bundle.min.js`): 1 to 4 ms each on a busy laptop. 500 new zaps took 2.9 s in the background, with the longest pause 63 ms, the very first check included; in one go they would stop the page for 2.2 s.

Not run: the full unit suite, the build, any browser.
