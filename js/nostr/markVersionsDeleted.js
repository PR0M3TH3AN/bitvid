// js/nostr/markVersionsDeleted.js
//
// Marks deleted versions as gone in the page's own copy. Only called once a
// relay has taken the delete: until then the video is still up for everybody,
// and the page shows it that way.

import { getActiveKey } from "./utils.js";

export function markVersionsDeleted(client, versions, { reverts = [], root = "" } = {}) {
  for (const video of versions) {
    const cached = client.allEvents.get(video.id) || video;
    const videoRootId = video.videoRootId || root || video.id;
    Object.assign(cached, {
      deleted: true,
      url: "",
      magnet: "",
      thumbnail: "",
      description: "This version was deleted by the creator.",
      videoRootId,
    });
    client.allEvents.set(video.id, cached);
    client.dirtyEventIds.add(video.id);

    const activeKey = getActiveKey(cached);
    if (activeKey) {
      client.activeMap.delete(activeKey);
      const marker = reverts.find((entry) => entry.targetId === video.id)?.event;
      client.recordTombstone(
        activeKey,
        Math.floor(Number.isFinite(marker?.created_at) ? marker.created_at : Date.now() / 1000),
      );
    }
  }
}
