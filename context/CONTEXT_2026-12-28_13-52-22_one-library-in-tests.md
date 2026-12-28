# One copy of the library in tests

- In a browser the page has one copy of its Nostr library, the one in `vendor/`. In Node its start-up code also finds the npm copy, and a test could change from one to the other half-way.
- The two close a connection differently, so `late-relay.test.mjs` could end red, or not end at all, with nothing wrong in the page.
