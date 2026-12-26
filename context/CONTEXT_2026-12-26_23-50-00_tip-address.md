# Profiles are checked before a tip

Goal: a tip goes to the address in the newest profile that the creator signed.

Touches: `js/payments/creatorAddress.js` (new), `js/payments/zapSplit.js`, `js/payments/zapSplitRules.js`, `js/ui/zapController.js`, `js/channelProfile.js`, `js/ownProfile.js`, `docs/nostr-client-overview.md`. No amount and no share changes.
