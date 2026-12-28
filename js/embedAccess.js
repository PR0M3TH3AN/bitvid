// js/embedAccess.js
// The embed shows what a direct link on the site shows: videos of creators the
// site lets in, and nothing before that is known.

import { accessControl } from "./accessControl.js";
import { devLogger } from "./utils/logger.js";

export const NOT_ON_THIS_SITE_MESSAGE = "This video isn't available on BitVid.";

/**
 * Whether the site's lists let this video through. Waits for them; on a first
 * visit the first relay that has them is enough. When no relay can be asked,
 * the copy from an earlier visit counts, and without one nobody is approved.
 *
 * @param {{id: string, pubkey: string}} video
 * @param {{eventId?: string, waitMs?: number}} [options]
 * @returns {Promise<boolean>}
 */
export async function isShownHere(video, { eventId = "", waitMs = 15000 } = {}) {
  const isLetIn = () =>
    accessControl.canAccess(video) &&
    ![video.id, eventId].some((id) => accessControl.isEventBlacklisted(id));

  const asked = accessControl.waitForReady().catch((error) => {
    devLogger.warn("[embed] Failed to read the site's lists:", error);
  });
  if (!accessControl.isRead) {
    await Promise.race([
      accessControl.readFromHolder(),
      new Promise((resolve) => setTimeout(resolve, waitMs)),
    ]);
    if (accessControl.isRead && isLetIn()) {
      return true;
    }
  }
  await asked;
  return isLetIn();
}
