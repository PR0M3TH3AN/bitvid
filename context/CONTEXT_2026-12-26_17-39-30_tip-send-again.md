# Send again pays only what is still open

Goal: after a tip that stopped half way, "Send" pays only what is open. When it isn't known whether a part was paid, the page says so, and the same invoice is used again.

Touches: `js/payments/paymentOutcome.js` (new), `js/payments/openTip.js` (new), `js/ui/openTipForm.js` (new), `js/payments/nwcClient.js`, `js/payments/zapSplit.js`, `js/payments/zapSplitRules.js`, `js/ui/zapController.js`, `js/ui/components/video-modal/zapController.js`, `js/ui/components/VideoModal.js`, `js/channelProfile.js`, the help page about tips. No amount and no share changes.
