// js/app/filesAfterDelete.js
//
// After "Delete All": removes the video's film, torrent and picture from the
// person's storage, unless another of their videos uses the same file. Never
// throws: the video itself is deleted already.

import r2Service from "../services/r2Service.js";
import { findUnusedFiles } from "../services/sharedFiles.js";
import { devLogger } from "../utils/logger.js";
import { safeEncodeNpub } from "../utils/nostrHelpers.js";
import { collectVideoStorageKeys } from "../utils/storagePointer.js";

export const FILE_NOTES = {
  shared: "Another of your videos uses the same file, so it stays in your storage.",
  unsure:
    "bitvid couldn't check whether another of your videos uses the same file, so it's still in your storage. You can remove it under My Videos.",
  locked:
    "Heads up: the hosted file is still in your storage bucket because storage is locked. Unlock storage and delete again, or remove it from your bucket manually.",
};

/** @returns {Promise<string>} what the person should know about the file, or "". */
export async function removeFilesAfterDelete({ client, video, pubkey, detail }) {
  // No relay has taken the delete: everybody still sees the video.
  if (detail?.result?.confirmed === false) {
    return "";
  }
  try {
    const settings = await r2Service.resolveConnection(safeEncodeNpub(pubkey) || "");
    const publicBaseUrl = settings?.publicBaseUrl || settings?.baseDomain || "";
    const isOurs = (entry) =>
      collectVideoStorageKeys({ videos: [entry], publicBaseUrl }).length > 0;
    const files = [{ url: video.url }, { thumbnail: video.thumbnail }].filter(isOurs);
    if (!files.length) {
      return "";
    }

    const addressOf = ({ url, thumbnail }) => url || thumbnail;
    const { free, sure } = await findUnusedFiles({
      client,
      pubkey,
      urls: files.map(addressOf),
      deleted: detail,
    });
    const unused = files.filter((file) => free.has(addressOf(file)));
    if (unused.length) {
      const cleanup = await r2Service.deleteVideoStorage({ videos: unused, pubkey });
      devLogger.log("[delete] Storage cleanup:", cleanup);
      if (cleanup?.reason === "storage-locked") {
        return FILE_NOTES.locked;
      }
    }
    if (unused.length < files.length) {
      return sure ? FILE_NOTES.shared : FILE_NOTES.unsure;
    }
  } catch (error) {
    devLogger.warn("[delete] Storage cleanup failed (note deletion still succeeded):", error);
  }
  return "";
}
