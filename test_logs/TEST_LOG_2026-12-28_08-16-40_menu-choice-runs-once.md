# A choice in a card's menu runs once

On this machine, each file alone, exit code 0:
- `tests/more-menu-controller.test.mjs` (10, one new), `blocked-stays-hidden` (22), `embed-asks-the-lists` (7), `embed-deleted`, `video-menu-renderers` (11), `ui/components/videoMenuRenderers` (11), `video-card-source-visibility` (9), `video-card-zap-totals` (1), `ui/video-list-view-*` (three files), `app/channel-profile-moderation` (6), `hidden-by-site` (8)
- `npm run lint`

Pressed by hand in a browser with the network blocked, 1280 wide, as a made-up admin: "Blacklist creator" in a card's menu and "Unblock" on the admin page. `tests/e2e/block-buttons.spec.ts` presses the same; it was listed here, not run.
