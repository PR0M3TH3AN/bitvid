# A deleted or edited video shows at once

Goal: after a delete the card leaves at once, after an edit the new version stands there, as soon as one relay has taken it.
Touches `js/app/listAfterChange.js` (new), `js/nostr/markVersionsDeleted.js` (new), `js/nostr/client.js`, `js/services/nip71MirrorSync.js`, `js/app.js`, `js/services/nostrService.js`, `js/channelProfile.js`, `js/ui/editModalController.js`.
