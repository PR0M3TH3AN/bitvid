import { devLogger } from "../utils/logger.js";
import r2Service from "../services/r2Service.js";
import blossomService, {
  blobSha256FromUrl,
} from "../services/blossomService.js";
import { getActiveSigner } from "../nostrClientRegistry.js";
import { readRelayPublishSummary } from "../nostrPublish.js";
import { findUnusedFiles } from "../services/sharedFiles.js";

export default class EditModalController {
  constructor({ services, state, ui, callbacks, helpers }) {
    this.services = services;
    this.state = state;
    this.ui = ui;
    this.callbacks = callbacks;
    this.helpers = helpers;
  }

  async open(target) {
    try {
      const normalizedTarget = this.helpers.normalizeActionTarget(target);
      const { triggerElement } = normalizedTarget;

      const blacklistedEventIds = this.state.getBlacklistedEventIds();
      const isAuthorBlocked = this.callbacks.isAuthorBlocked;

      const latestVideos = await this.services.nostrService.fetchVideos({
        blacklistedEventIds,
        isAuthorBlocked: (pubkey) => isAuthorBlocked(pubkey),
      });

      const video = await this.helpers.resolveVideoActionTarget({
        ...normalizedTarget,
        preloadedList: latestVideos,
      });

      // 2) Basic ownership checks
      const pubkey = this.state.getPubkey();
      if (!pubkey) {
        this.ui.showError("Please login to edit videos.");
        return;
      }
      const userPubkey = (pubkey || "").toLowerCase();
      const videoPubkey = (video?.pubkey || "").toLowerCase();
      if (!video || !videoPubkey || videoPubkey !== userPubkey) {
        this.ui.showError("You do not own this video.");
        return;
      }

      const editModal = this.ui.getEditModal();
      if (!editModal) {
        this.ui.showError("Edit modal is not available right now.");
        return;
      }

      try {
        await editModal.load();
      } catch (error) {
        devLogger.error("Failed to load edit modal:", error);
        this.ui.showError(`Failed to initialize edit modal: ${error.message}`);
        return;
      }

      try {
        await editModal.open(video, { triggerElement });
      } catch (error) {
        devLogger.error("Failed to open edit modal:", error);
        this.ui.showError("Edit modal is not available right now.");
      }
    } catch (err) {
      devLogger.error("Failed to edit video:", err);
      this.ui.showError("Failed to edit video. Please try again.");
    }
  }

  async handleSubmit(event) {
    const detail = event?.detail || {};
    const { originalEvent, updatedData } = detail;
    if (!originalEvent || !updatedData) {
      return;
    }

    const pubkey = this.state.getPubkey();
    const editModal = this.ui.getEditModal();

    if (!pubkey) {
      this.ui.showError("Please login to edit videos.");
      if (editModal?.setSubmitState) {
        editModal.setSubmitState({ pending: false });
      }
      return;
    }

    try {
      const editedEvent = await this.services.nostrService.handleEditVideoSubmit({
        originalEvent,
        updatedData,
        pubkey,
      });

      // #49: an all-timeout publish reaches here flagged unconfirmed — say so
      // honestly instead of claiming a confirmed update.
      const tally = readRelayPublishSummary(editedEvent);
      const isTaken = tally?.accepted > 0;
      if (tally?.unconfirmed === true && !isTaken) {
        this.ui.showSuccess(
          "Video update sent, but no relay has confirmed it yet — it may take a moment to propagate.",
        );
      } else {
        this.ui.showSuccess("Video updated successfully!");
      }

      if (editModal?.setSubmitState) {
        editModal.setSubmitState({ pending: false });
      }

      if (typeof editModal.close === "function") {
        editModal.close();
      }

      this.callbacks.forceRefreshAllProfiles();

      // Until a relay has taken the edit, everybody still sees the old files.
      if (isTaken) {
        await this.removeReplacedFiles({ before: detail.video, after: updatedData, pubkey });
      }
    } catch (error) {
      devLogger.error("Failed to edit video:", error);
      this.ui.showError("Failed to edit video. Please try again.");
      if (editModal?.setSubmitState) {
        editModal.setSubmitState({ pending: false });
      }
    }
  }

  /**
   * Removes a film or picture that was genuinely replaced (old and new are both
   * there and differ) from the person's storage, unless something else of theirs
   * uses it. The film also takes its .torrent. Never fails the edit.
   */
  async removeReplacedFiles({ before, after, pubkey }) {
    try {
      const replaced = [];
      if (after.urlEdited && before?.url && after.url && before.url !== after.url) {
        replaced.push({ url: before.url });
      }
      if (before?.thumbnail && after.thumbnail && before.thumbnail !== after.thumbnail) {
        replaced.push({ thumbnail: before.thumbnail });
      }
      if (!replaced.length) {
        return;
      }

      const addressOf = ({ url, thumbnail }) => url || thumbnail;
      const { free } = await findUnusedFiles({
        client: this.services.nostrService.nostrClient,
        pubkey,
        urls: replaced.map(addressOf),
      });
      const unused = replaced.filter((entry) => free.has(addressOf(entry)));
      if (!unused.length) {
        return;
      }

      const cleanup = await r2Service.deleteVideoStorage({ videos: unused, pubkey });
      if (cleanup?.deleted?.length) {
        devLogger.log(`[edit] Removed ${cleanup.deleted.length} superseded storage object(s).`);
      }

      // Blossom files aren't R2/S3 keys: each goes from its own server (BUD-12).
      const signer = getActiveSigner();
      if (typeof signer?.signEvent !== "function") {
        return;
      }
      for (const url of unused.map(addressOf).filter(blobSha256FromUrl)) {
        await blossomService.deleteByUrl({ url, signer: (draft) => signer.signEvent(draft) });
      }
    } catch (error) {
      devLogger.warn("[edit] Storage cleanup failed (edit still succeeded):", error);
    }
  }
}
