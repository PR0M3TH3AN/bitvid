# Two small mends around a deleted video

Goal: deleting goes on when one relay refuses at once and the others haven't answered yet, and the sentence "This video was deleted by its author." stays until the person has read it.

Touches: `js/nostr/client.js` (`revertVideo`), `js/ui/notificationController.js`, `js/app.js`, `js/app/playbackCoordinator.js`.

With them, two small things people read: the forms for an appeal, a bug, a feature request and feedback say that they are public, and "Download backup" under the new keys is a button that can be read.

Touches as well: four files in `components/iframe_forms/`, `components/login-modal.html`.
