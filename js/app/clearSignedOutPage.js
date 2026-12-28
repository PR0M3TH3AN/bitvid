import { closeAccountWindows, showsAccountView } from "../ui/accountCover.js";
import { devLogger } from "../utils/logger.js";

/** What the page has just said was about the account that is gone. */
export function clearAccountSentences(app) {
  app.showStatus?.("");
  app.showSuccess?.("");
}

/**
 * Takes away what only the signed-in person may see or press: the buttons that
 * need an account, their open windows with what was typed there, their own lists
 * and the direct messages. Signing out calls this before it awaits anything, so
 * a slow relay can't keep them on screen.
 *
 * @returns {{ hadAccountView: boolean }} whether the page showed one of the
 *   account's own lists, and so needs another view now.
 */
export function clearSignedOutPage(app) {
  app.applyLoggedOutUiState();
  clearAccountSentences(app);

  const doc = typeof document === "undefined" ? null : document;
  const hadAccountView = showsAccountView(doc);
  try {
    if (hadAccountView) {
      doc.getElementById("viewContainer").replaceChildren();
    }
    closeAccountWindows(doc, { keepProfile: true });
    if (app.uploadModal?.form) {
      app.uploadModal.resetForm();
    }
  } catch (error) {
    devLogger.warn("Failed to close the account's windows during logout:", error);
  }

  try {
    app.nostrService?.stopDirectMessageSubscription?.();
  } catch (error) {
    devLogger.warn("Failed to stop DM subscription during logout:", error);
  }

  try {
    app.nostrService?.clearDirectMessages?.({ emit: true });
  } catch (error) {
    devLogger.warn("Failed to clear cached DMs during logout:", error);
  }

  return { hadAccountView };
}
