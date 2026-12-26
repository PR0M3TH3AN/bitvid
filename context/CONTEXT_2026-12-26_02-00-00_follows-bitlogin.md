# The page follows a sign-out in BitLogin

Goal: when somebody signs out, locks or changes the account in BitLogin's form, bitvid's page does the same.

Touches: `js/app/bitloginFollower.js` (new), `js/ui/accountCover.js` (new), `js/ui/accountNotice.js` (new), `js/ui/bitloginModalIntegration.js`, `js/nostr/adapters/bitloginAdapter.js`, `js/nostr/signRequestQueue.js`, `js/app/authSessionCoordinator.js`, `js/app/clearSignedOutPage.js`, `js/ui/components/UploadModal.js`, `js/ui/components/EditModal.js`, `js/ui/components/editModalUpload.js`, `js/services/authProviders/bitlogin.js`, `js/relayManager.js`, `js/subscriptions.js`, `js/userBlocks.js`, `js/services/hashtagPreferencesService.js`, `js/services/nostrService.js`, `views/`, `css/`, `docs/auth-architecture.md`.
