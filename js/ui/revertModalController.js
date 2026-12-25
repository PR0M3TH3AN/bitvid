export const REVERT_AWAY_MESSAGE =
  "Revert is away for now while we rebuild it.";

/**
 * "Revert" is away while it is rebuilt. No menu offers it, and whatever still
 * gets here is told so. Nothing is signed and nothing is sent.
 */
export default class RevertModalController {
  constructor({ revertModal, ui = {} }) {
    this.revertModal = revertModal;
    this.ui = ui;
  }

  async open() {
    this.ui.showError?.(REVERT_AWAY_MESSAGE);
  }

  async handleConfirm() {
    this.revertModal?.close?.();
    this.ui.showError?.(REVERT_AWAY_MESSAGE);
  }
}
