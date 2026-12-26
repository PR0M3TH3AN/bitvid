# bitvid starts without other servers

- `tests/start-without-other-servers.test.mjs`: 10 passed.
- `tests/late-relay.test.mjs`: 6 passed, with the Nostr library the page ships. Relays that connect after 5.5 and 11 seconds, one that refuses at first, one that never opens.
- `tests/e2e/start-without-other-servers.spec.ts`: new, three tests with every other server shut. Two were red in their first CI run: one because its film was shut too, so its card was rightly hidden, the other because of the 4.4 seconds. Both mended. The second run, in another browser, showed the video, and an empty page during the five seconds before it; that is mended too. CI runs them again.
- Neighbouring files for the content rules, the lists, storage and uploads: passed.
- `npm run lint`: passed.
