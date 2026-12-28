# Waiting for a signer on another device

`npm run lint`: exit code 0. In a browser at 375 wide, with an answer that comes late: after three seconds the page says "Waiting for your signer. Confirm it there.", and the line goes with the answer.

`tests/own-account-signs.test.mjs` has two new tests for it. No test files were run here with this change before the push, and no real signer was used.
