# The first list doesn't wait for the slowest relay

- `tests/first-list-early.test.mjs`: 22 passed, with relays on this machine and the network shut (`tests/test-helpers/only-this-machine.mjs`); the last one checks that nothing was sent elsewhere. Faults put in on purpose each turned one or more red.
- `tests/app/hash-change-handler.test.mjs`: 8 passed, five of them new.
- 52 neighbouring files, one with two new tests: the list waits for the reports of connected relays only, and while none is connected for the first that answers, one second at most: passed. `npm run lint`: passed.
- `tests/e2e/first-list-early.spec.ts`: new, three tests with pictures. Not run by hand; it runs in CI. Its first run there was red: the first card waited 4.4 seconds for reports from the relay that never opens. The same scene in a browser pane: first card after 5.25 s before that was mended, 0.79 s after. The test now writes down its moments (lists read, videos asked for, videos there, first card) and judges the steps between them.
- Measured on one laptop in a browser pane, signed out, both versions served from it, three visits each (seconds):
  - first visit, view: 13.8, 13.8, 13.8 before; 1.0, 0.9, 0.9 after. First card: 16.2, 16.1, 16.2 before; 2.6, 2.4, 2.2 after.
  - next visit, view: 5.0, 5.0, 5.0 before; 1.1, 1.0, 0.6 after. First card: 7.3, 7.4, 7.4 before; 1.7, 1.3, 1.4 after. These first cards are the 20 or so that the browser keeps; the longer list came after 3.2, 2.4, 2.7. They wait up to a second for reports; without that wait they stood after 0.8 to 1.0.
- Not measured: a phone, a slow connection, somebody signed in, a visit on which no relay has the admins' lists.
