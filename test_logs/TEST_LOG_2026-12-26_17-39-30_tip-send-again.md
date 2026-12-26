# Send again pays only what is still open

All with exit code 0, by hand, with a stand-in wallet, stand-in relays and made-up keys:

- `tests/payment-outcome.test.mjs`: 15 (the real connection code, a stand-in wallet).
- `tests/tip-send-again.test.mjs`: 14 (the player's own form and buttons).
- `tests/tip-address-channel.test.mjs`: 2 (the creator page's own form and buttons).
- `tests/tip-address-checked.test.mjs`: 12. `tests/video-modal-zap.test.mjs`: two expectations follow the new rule.
- 65 neighbouring files, and `npm run lint`.
- Both forms looked at in a browser at 375 and 1280.
- Not tried: a real payment, a real wallet.
