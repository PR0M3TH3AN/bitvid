// js/utils/videoKey.js

/**
 * The same for every version of one video. An author picks the video's number or
 * name (`videoRootId`), so two authors may both call a video "video1". Only
 * together with the author does it stand for one video.
 */
export function videoKey(video) {
  const root = video?.videoRootId || video?.id || "";
  const author = typeof video?.pubkey === "string" ? video.pubkey.trim().toLowerCase() : "";
  return root ? `${author}:${root}` : "";
}
