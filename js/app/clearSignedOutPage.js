import { devLogger } from "../utils/logger.js";

/**
 * Takes away what only the signed-in person may see or press: the buttons that
 * need an account, and the direct messages. Signing out calls this before it
 * awaits anything, so a slow relay can't keep them on screen.
 */
export function clearSignedOutPage(app) {
  app.applyLoggedOutUiState();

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
}
