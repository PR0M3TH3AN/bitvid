# A choice in a card's menu runs once

- The menu runs the chosen action itself. It no longer hands it on to the list view as well, which ran it a second time.
- Files: `js/ui/moreMenuController.js`, `js/ui/components/VideoCard.js`, `js/app.js`, `tests/more-menu-controller.test.mjs`, `tests/e2e/block-buttons.spec.ts` (new).
