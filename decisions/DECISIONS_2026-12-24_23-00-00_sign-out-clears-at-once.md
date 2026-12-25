# Decisions: signing out updates the page at once

- `clearSignedOutPage()` runs first in the sign-out clean-up, before any await.
- The admin pane is hidden and emptied directly, without a refresh of the moderation lists. Signing in still refreshes it.
- Two reports of one sign-out still share one clean-up. A sign-out with a different detail and its own pubkey gets a clean-up of its own.
- The e2e test is unchanged.
- A loaded profile never selects the account. `handleProfileUpdated` used to take `detail.pubkey` as the active account when no active one was given; signing in and switching already select it themselves.
