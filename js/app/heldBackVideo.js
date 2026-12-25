// Which videos stay closed on every way in: a card, a shared link, the history
// list or the embedded player.

import { ALLOW_NSFW_CONTENT } from "../config.js";

const lower = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

/** Marked as adult, while this site doesn't show such videos to others. */
export function isAdultHeldBack(
  video,
  { viewerPubkey = "", allowAdult = ALLOW_NSFW_CONTENT } = {},
) {
  if (video?.isNsfw !== true || allowAdult === true) {
    return false;
  }
  const viewer = lower(viewerPubkey);
  return !viewer || viewer !== lower(video.pubkey);
}

/** The full rule, for a page that doesn't open videos through the main player. */
export function isHeldBack(video, { accessControl, viewerPubkey, allowAdult } = {}) {
  if (!video || video.deleted === true) {
    return true;
  }
  if (isAdultHeldBack(video, { viewerPubkey, allowAdult })) {
    return true;
  }
  if (accessControl?.getEventBlacklist?.().includes(video.id)) {
    return true;
  }
  return accessControl?.canAccess?.(video.pubkey) === false;
}
