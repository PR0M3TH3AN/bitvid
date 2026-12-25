// js/app/listAfterChange.js
//
// What the page shows right after the person deleted or edited a video.
//
// The page itself knows the newest state, so nothing here waits for a relay:
// a deleted video leaves the screen at once, an edited one shows its new
// version. Then every open list is drawn again from the page's own copy, which
// also replaces any drawing that was started before the change.

import { FEED_TYPES } from "../constants.js";
import { devLogger } from "../utils/logger.js";

const MAIN_FEEDS = new Set([
  "recent",
  FEED_TYPES.FOR_YOU,
  FEED_TYPES.KIDS,
  FEED_TYPES.EXPLORE,
  FEED_TYPES.TRENDING,
  FEED_TYPES.MOST_ZAPPED,
]);

const rootOf = (video) => video?.videoRootId || video?.id || "";

/**
 * Bring a list of shown videos up to date: gone ones leave, older versions are
 * replaced by the newest one, everything else stays as and where it is.
 */
export function withNewestVersions(videos, { newest = [], isGone = () => false } = {}) {
  const byRoot = new Map();
  for (const video of newest) {
    const root = rootOf(video);
    const known = byRoot.get(root);
    if (root && (!known || video.created_at > known.created_at)) {
      byRoot.set(root, video);
    }
  }
  return (Array.isArray(videos) ? videos : [])
    .filter((video) => video && !isGone(video))
    .map((video) => {
      const latest = byRoot.get(rootOf(video));
      return latest && latest.created_at > video.created_at ? latest : video;
    });
}

function removeCards(ids, root) {
  if (!ids.size || typeof root?.querySelectorAll !== "function") {
    return;
  }
  for (const card of root.querySelectorAll("[data-video-card][data-video-id]")) {
    if (ids.has(card.dataset.videoId)) {
      card.remove();
    }
  }
}

/**
 * @param {object} app
 * @param {object} detail  What nostrService says with "videos:deleted" or "videos:edited".
 * @param {object} deps    The other places that show videos.
 */
export async function showVideoChange(
  app,
  detail = {},
  { subscriptions = null, refreshChannelGrid = null, root = globalThis.document } = {},
) {
  // No relay has taken the delete: the video is still up, and stays in sight.
  if (detail?.result?.confirmed === false) {
    return;
  }
  const service = app.nostrService;
  const reason = "video-changed";
  const running = app.loadVideosPromise;

  const newest = service.getFilteredActiveVideos({
    blacklistedEventIds: app.blacklistedEventIds,
    isAuthorBlocked: (pubkey) => app.isAuthorBlocked(pubkey),
  });
  const isGone = (video) => service.isVideoUnavailable(video);

  // The page's own copy first: every list below is drawn from it.
  service.replaceCachedVersions(newest);

  const view = app.videoListView;
  if (view?.currentVideos?.length) {
    void app.renderVideoList({
      videos: withNewestVersions(view.currentVideos, { newest, isGone }),
      metadata: { ...(view.state?.feedMetadata || {}), reason },
    });
  }

  const deleted = Array.isArray(detail?.result?.reverts) ? detail.result.reverts : [];
  removeCards(new Set(deleted.map((entry) => entry?.targetId).filter(Boolean)), root);

  const attempt = (label, run) =>
    Promise.resolve()
      .then(run)
      .catch((error) => devLogger.warn(`[listAfterChange] ${label} was not drawn again:`, error));

  const drawMain = () => {
    const feed = app.feedTelemetryState?.activeFeed;
    return MAIN_FEEDS.has(feed)
      ? app.refreshFeed(feed, { reason, fallbackVideos: newest.filter((video) => !isGone(video)) })
      : null;
  };

  await Promise.all([
    attempt("The list", drawMain),
    attempt("The subscriptions list", () => subscriptions?.refreshActiveFeed?.({ reason })),
    attempt("The channel's list", () => refreshChannelGrid?.({ reason })),
  ]);

  // A load that was running when the change came may still draw. Once it is
  // through, draw again so that the last word is the state after the change.
  if (running) {
    await attempt("The running load", () => running);
    await attempt("The list", drawMain);
  }
}
