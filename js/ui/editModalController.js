import { whyNotPublished } from "../nostr/whyNotSigned.js";
import { devLogger } from "../utils/logger.js";
import { readRelayPublishSummary, SENT_UNCONFIRMED } from "../nostrPublish.js";
import { removeUnusedFiles } from "../services/sharedFiles.js";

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
        this.ui.showSuccess(SENT_UNCONFIRMED);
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

      await this.removeReplacedFiles({
        before: detail.video,
        after: updatedData,
        pubkey,
        isTaken,
      });
    } catch (error) {
      devLogger.error("Failed to edit video:", error);
      this.ui.showError(whyNotPublished(error, "Failed to edit video. Please try again."));
      if (editModal?.setSubmitState) {
        editModal.setSubmitState({ pending: false });
      }
    }
  }

  /**
   * Removes a film or picture that was genuinely replaced (old and new are both
   * there and differ) from the person's storage, once a relay has taken the edit
   * and unless something else of theirs uses it. Never fails the edit.
   */
  async removeReplacedFiles({ before, after, pubkey, isTaken }) {
    const files = {};
    if (after.urlEdited && before?.url && after.url && before.url !== after.url) {
      files.url = before.url;
    }
    if (before?.thumbnail && after.thumbnail && before.thumbnail !== after.thumbnail) {
      files.thumbnail = before.thumbnail;
    }
    if (files.url || files.thumbnail) {
      await removeUnusedFiles({
        isTaken,
        client: this.services.nostrService.nostrClient,
        pubkey,
        files,
      });
    }
  }
}
