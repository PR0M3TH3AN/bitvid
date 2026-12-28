# Test log: the block buttons in the browser test

- On GitHub, `tests/e2e/block-buttons.spec.ts` failed in `e2e`, twice, with 221 others passing. It turned every outside server away, its films' too, and a card whose film can't be reached is hidden. Its films can be reached now.
- Looked at by hand with a stand-in relay, made-up accounts, 375 wide: with films that can't be reached both cards are hidden; with films that can, "Blacklist creator" and "Unblock" do what the test expects.
- The test asks for the menu's rows also where a screen reader wouldn't find them yet, and closes every web socket to another machine.
- The changed test ran on this machine, on the source with its styles built, not on a finished build: passes in Chromium and in Firefox.
