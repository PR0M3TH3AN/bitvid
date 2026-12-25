# bitvid starts without other servers

- `tests/start-without-other-servers.test.mjs`: 10 passed.
- `tests/late-relay.test.mjs`: 4 passed. A relay that connects after 5.5 seconds, one that refuses at first, one that never opens.
- `tests/e2e/start-without-other-servers.spec.ts`: new, three tests with every other server shut. Not run by hand; it runs in CI.
- Neighbouring files for the content rules, the lists, storage and uploads: passed.
- `npm run lint`: passed.
