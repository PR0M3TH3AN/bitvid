# Tips say where they go

- `node scripts/run-targeted-tests.mjs` on zap-split-rules (new), zap-split, zap-shared-state, video-modal-zap, validate-config, channel-relay-timeout, minimal-channel-profile, video-modal-accessibility, modal-accessibility, edit-modal-submit-state, app/channel-profile-moderation: pass.
- The new test against the old `zapSplit.js`: fails as expected (creator unpaid, 300 of 1000 sats sent to the platform).
- `npm run lint`: pass. `npm run build`: pass.
- Built site in headless Chrome, relays blocked: the terms page opens, the tip window and menu show the new wording, no page errors. No real payment was made.
- The full unit suite and the e2e tests are left to CI.
- Share set to 8%: the five tip and config tests and lint pass again.
- CI's `login-flows` "buttons hide after logout" failed. Run four times locally it fails 3 of 4 on this branch and 3 of 4 on main (69b89d70), so it is not from this change.
