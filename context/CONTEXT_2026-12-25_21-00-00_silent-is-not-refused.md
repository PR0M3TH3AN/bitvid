# A relay that doesn't answer hasn't refused

Goal: when a relay takes a video and never answers, upload, edit and delete say "Sent, but no relay has confirmed it yet." and not that it failed.
Touches `js/nostrPublish.js`, `js/nostr/publishHelpers.js`, `js/nostr/client.js`, `js/ui/editModalController.js`, `js/app.js`, and the lists that used the same check (`js/subscriptions.js`, `js/userBlocks.js`, `js/services/hashtagPreferencesService.js`, `js/relayManager.js`).
