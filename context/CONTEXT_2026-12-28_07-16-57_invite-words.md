# What an account reads that isn't approved yet

Goal: someone who can't sign in, because the site is invite-only, reads why and what to do, and the form for it stands below.

Touches: `js/accessWords.js` (new), the four sign-in ways in `js/services/authProviders/`, `js/services/authService.js`, `js/nostr/managers/SignerManager.js`, `js/ui/loginModalController.js`, `components/login-modal.html`, `content/docs/getting-started.md`, `content/docs/guides/upload-content.md`. Who may sign in doesn't change.
