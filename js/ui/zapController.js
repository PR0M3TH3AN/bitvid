import { isDevMode } from "../config.js";
import { LOGIN_TO_ZAP_MESSAGE } from "../payments/zapMessages.js";
import {
  calculateZapShares,
  fetchLightningMetadata,
  formatMinRequirement,
  getCachedLightningEntry,
  getCachedMetadataByUrl,
  getCachedPlatformLightningAddress,
  isZapAllowanceExhaustedError,
  isMetadataEntryFresh,
  normalizeLightningAddressKey,
  rememberLightningMetadata,
  setCachedPlatformLightningAddress,
  buildZapAllowanceExhaustedMessage,
  validateInvoiceAmount,
} from "../payments/zapSharedState.js";
import {
  describeZapSplit,
  isFailedReceipt,
  resolveSharesForAddresses,
} from "../payments/zapSplitRules.js";
import {
  asksFirst,
  describeOpenParts,
  describeOpenTip,
  describePaidRest,
  describeUnclearTip,
  keepTip,
  keptTip,
  mayForgetTip,
  openAmount,
  openTip,
  payInvoiceAgain,
  payOpenTip,
  startTip,
  TIP_DROPPED_MESSAGE,
  tipKey,
  TIP_UNDER_WAY_MESSAGE,
} from "../payments/openTip.js";
import {
  resolveLightningAddress,
  fetchPayServiceData,
  requestInvoice,
} from "../payments/lnurl.js";
import { getPlatformLightningAddress } from "../payments/platformAddress.js";
import { addressForTip, readCreatorAddress } from "../payments/creatorAddress.js";
import { devLogger, userLogger } from "../utils/logger.js";
import {
  ensureWallet as ensureWalletDefault,
  sendPayment as sendPaymentDefault,
  resetWalletClient as resetWalletClientDefault,
} from "../payments/nwcClient.js";

export default class ZapController {
  constructor({
    videoModal,
    getCurrentVideo,
    nwcSettings,
    getActiveNwcSettings,
    isUserLoggedIn,
    hasSessionActor,
    hasActiveWalletConnection,
    splitAndZap,
    notifyLoginRequired,
    payments = {},
    callbacks = {},
    requestWalletPane,
  } = {}) {
    this.videoModal = videoModal || null;
    this.getCurrentVideo =
      typeof getCurrentVideo === "function" ? getCurrentVideo : () => null;
    this.nwcSettings =
      nwcSettings &&
      typeof nwcSettings === "object" &&
      typeof nwcSettings.getActiveNwcSettings === "function"
        ? nwcSettings
        : null;
    if (this.nwcSettings) {
      this.getActiveNwcSettings = () =>
        this.nwcSettings.getActiveNwcSettings();
    } else if (typeof getActiveNwcSettings === "function") {
      this.getActiveNwcSettings = getActiveNwcSettings;
    } else {
      this.getActiveNwcSettings = () => ({});
    }
    this.isUserLoggedIn =
      typeof isUserLoggedIn === "function" ? isUserLoggedIn : () => false;
    this.hasSessionActor =
      typeof hasSessionActor === "function" ? hasSessionActor : () => false;
    if (
      this.nwcSettings &&
      typeof this.nwcSettings.hasActiveWalletConnection === "function"
    ) {
      this.hasActiveWalletConnection = () =>
        this.nwcSettings.hasActiveWalletConnection();
    } else if (typeof hasActiveWalletConnection === "function") {
      this.hasActiveWalletConnection = hasActiveWalletConnection;
    } else {
      this.hasActiveWalletConnection = () => false;
    }
    this.splitAndZap =
      typeof splitAndZap === "function" ? splitAndZap : () => Promise.resolve();
    this.notifyLoginRequired =
      typeof notifyLoginRequired === "function" ? notifyLoginRequired : null;
    this.payments = payments || {};
    this.callbacks = {
      onSuccess: typeof callbacks.onSuccess === "function" ? callbacks.onSuccess : null,
      onError: typeof callbacks.onError === "function" ? callbacks.onError : null,
      // Fires with { video, sats } after a fully-successful send so the app can
      // optimistically bump the video's zap total (badge updates instantly).
      onZapSuccess:
        typeof callbacks.onZapSuccess === "function" ? callbacks.onZapSuccess : null,
    };
    this.requestWalletPane =
      typeof requestWalletPane === "function" ? requestWalletPane : null;

    this.modalZapInFlight = false;
    this.modalZapRetryState = null;
    this.modalZapAmountValue = 0;
    this.modalZapCommentValue = "";
  }

  /** Public API **/

  setVisibility(visible) {
    const lightningVisible = !!visible;
    const loggedIn = this.isUserLoggedIn();
    const shouldShow = lightningVisible;
    const requiresLogin = shouldShow && !loggedIn;
    const hasWallet = this.hasActiveWalletConnection();
    if (this.videoModal) {
      this.videoModal.setZapVisibility({
        visible: shouldShow,
        requiresLogin,
      });
      this.videoModal.setWalletPromptVisible(
        shouldShow && !requiresLogin && !hasWallet,
      );
    }
  }

  resetState({ preserveAmount = false } = {}) {
    if (!preserveAmount) {
      this.modalZapAmountValue = 0;
    }
    this.modalZapCommentValue = "";
    this.modalZapInFlight = false;
    this.resetRetryState();
    if (this.videoModal) {
      this.videoModal.setZapCompleted(false);
      this.videoModal.resetZapForm({
        amount: preserveAmount ? this.modalZapAmountValue || "" : "",
        comment: "",
      });
      this.videoModal.setZapPending(false);
      this.videoModal.setZapSplitSummary(describeZapSplit());
    }
  }

  open(options = {}) {
    const config =
      options && typeof options === "object" ? options : Object.create(null);
    const requiresLogin = Boolean(config.requiresLogin);
    this.resetFeedback();
    if (requiresLogin) {
      if (this.notifyLoginRequired) {
        this.notifyLoginRequired();
      } else {
        this.notifyError(LOGIN_TO_ZAP_MESSAGE);
      }
      return false;
    }
    if (!this.isUserLoggedIn()) {
      if (this.notifyLoginRequired) {
        this.notifyLoginRequired();
      } else {
        this.notifyError(LOGIN_TO_ZAP_MESSAGE);
      }
      return false;
    }
    this.applyDefaultAmount();
    this.showOpenTip();
    this.preloadLightningMetadata().catch((error) => {
      devLogger.warn("[zap] Preload metadata error:", error);
    });
    return true;
  }

  close() {
    this.resetFeedback();
  }

  setAmount(amount) {
    const rawAmount = Number(amount);
    const fallback = this.videoModal?.getZapAmountValue?.() || 0;
    const value = Number.isFinite(rawAmount) ? rawAmount : fallback;
    this.modalZapAmountValue = Math.max(0, Math.round(value || 0));
    this.resetFeedback();
    if (mayForgetTip(this.modalZapRetryState)) {
      this.resetRetryState();
    }
    this.showOpenTip();
    this.updateSplitSummary();
  }

  /** Where this tip belongs: this account's, for this video. */
  getTipKey() {
    const video = this.getCurrentVideo() || {};
    // A root id is only the author's own: two authors may use the same one.
    return tipKey(`video:${video.pubkey || ""}:${video.videoRootId || video.id || ""}`);
  }

  /** A hint about the creator's host. What is open of a tip matters more. */
  showHint(message, tone) {
    if (!keptTip(this.getTipKey())) {
      this.videoModal?.setZapStatus(message, tone);
    }
  }

  /** Says again what is still open, after the form was closed or another video shown. */
  showOpenTip() {
    const rest = keptTip(this.getTipKey());
    if (rest) {
      this.markRetryPending(rest);
      this.videoModal?.setZapStatus(rest.message || "", "warning");
    }
  }

  setComment(comment) {
    if (typeof comment === "string") {
      this.modalZapCommentValue = comment.trim();
      return;
    }
    const fallback = this.videoModal?.getZapCommentValue?.();
    this.modalZapCommentValue = typeof fallback === "string" ? fallback : "";
  }

  async sendZap({ amount, comment } = {}) {
    if (this.modalZapInFlight) {
      return;
    }

    this.videoModal?.setZapCompleted(false);

    const numericAmount = Number.isFinite(Number(amount))
      ? Number(amount)
      : this.modalZapAmountValue;
    const roundedAmount = Math.max(0, Math.round(numericAmount || 0));
    this.modalZapAmountValue = roundedAmount;

    const trimmedComment =
      typeof comment === "string" ? comment.trim() : this.modalZapCommentValue;
    this.modalZapCommentValue = trimmedComment;

    const key = this.getTipKey();
    const rest = keptTip(key) || this.modalZapRetryState;
    if (!roundedAmount && !rest) {
      const message = "Enter a zap amount greater than zero.";
      this.videoModal?.setZapStatus(message, "error");
      this.notifyError(message);
      return;
    }

    const walletSettings = this.getWalletSettingsOrPrompt();
    if (!walletSettings) {
      return;
    }

    const tipOver = startTip(key);
    if (!tipOver) {
      this.videoModal?.setZapStatus(TIP_UNDER_WAY_MESSAGE, "warning");
      return;
    }
    this.modalZapInFlight = true;
    if (keptTip(key)) {
      this.videoModal?.showOpenZap?.(openAmount(rest)); // without "Don't send the rest"
    }
    if (asksFirst(rest) && !(await this.maySendAgain(key, rest))) {
      tipOver();
      this.modalZapInFlight = false;
      this.showOpenTip();
      return;
    }
    this.videoModal?.setZapPending(true);
    // In-flight/pending status is informational, not a warning — "warning" colored
    // it alarmingly (text-warning-strong) and counted as a warning in the flow.
    this.videoModal?.setZapStatus(`Sending ${roundedAmount} sats…`, "neutral");
    this.videoModal?.clearZapReceipts();

    try {
      if (rest) {
        const retrySuccess = await this.executeRetry({
          key,
          rest,
          walletSettings,
          comment: trimmedComment,
        });
        if (retrySuccess) {
          this.modalZapCommentValue = "";
          this.videoModal?.resetZapForm({ amount: "", comment: "" });
          this.videoModal?.setZapCompleted(true);
        }
        this.applyDefaultAmount();
        if (retrySuccess && rest.unclear) {
          this.videoModal?.setZapStatus(describePaidRest(rest), "success");
        }
        return;
      }

      const attempt = await this.runZapAttempt({
        amount: roundedAmount,
        walletSettings,
        comment: trimmedComment,
      });
      if (!attempt) {
        this.videoModal?.setZapStatus("", "neutral");
        return;
      }

      const { context, result } = attempt;
      const receipts = Array.isArray(result?.receipts) ? result.receipts : [];

      const failureReceipts = receipts.filter((receipt) => {
        if (!receipt || typeof receipt !== "object") {
          return false;
        }
        if (typeof receipt.status === "string" && receipt.status !== "success") {
          return true;
        }
        return Boolean(receipt.error);
      });

      if (failureReceipts.length) {
        this.videoModal?.renderZapReceipts(receipts, { partial: true });

        const failureShares = failureReceipts
          .map((receipt) => {
            const amount = Math.max(0, Math.round(Number(receipt.amount) || 0));
            return {
              type: receipt.recipientType || receipt.type || "creator",
              amount,
              address:
                typeof receipt.address === "string" && receipt.address
                  ? receipt.address
                  : undefined,
              error: receipt.error,
            };
          })
          .filter((share) => share.amount > 0);

        if (failureShares.length) {
          const paid = receipts.some((receipt) => !isFailedReceipt(receipt));
          this.rememberTip(key, openTip(failureShares, paid), trimmedComment);
        }
        const isUnclear = keptTip(key)?.unclear === true;

        const shareSummary = failureShares
          .map((share) => {
            const label =
              share.type === "platform"
                ? "Platform"
                : share.type === "creator"
                ? "Creator"
                : "Lightning";
            return `${label} ${share.amount} sats`;
          })
          .join(", ");

        const failureMessage = failureReceipts
          .map((receipt) => {
            if (typeof receipt?.error?.message === "string") {
              return receipt.error.message;
            }
            if (typeof receipt?.error === "string") {
              return receipt.error;
            }
            return "";
          })
          .find((message) => message);

        const budgetReceipt = failureReceipts.find((receipt) =>
          isZapAllowanceExhaustedError(receipt?.error)
        );
        const isBudgetExceeded =
          Boolean(budgetReceipt) ||
          (typeof failureMessage === "string" &&
            /budget exceeded/i.test(failureMessage));

        let warningMessage;
        if (isUnclear) {
          warningMessage = describeUnclearTip(keptTip(key));
        } else if (isBudgetExceeded) {
          warningMessage =
            "Budget exceeded. Increase your wallet zap limit or reduce the platform fee, then retry the remaining shares.";
        } else if (failureMessage) {
          warningMessage = failureMessage;
        } else {
          warningMessage =
            "Some zap shares failed. Press Send again to retry the remaining shares.";
        }

        if (shareSummary && !isUnclear) {
          const normalized = warningMessage.replace(/\.*$/, "");
          warningMessage = `${normalized}. Remaining share(s): ${shareSummary}.`;
        }

        this.showTipStopped(key, warningMessage);
        return;
      }

      const unvalidatedReceipts = receipts.filter((receipt) => {
        if (!receipt || typeof receipt !== "object") {
          return false;
        }
        const status =
          typeof receipt.status === "string" ? receipt.status.toLowerCase() : "success";
        if (status !== "success" && status !== "") {
          return false;
        }
        const validationStatus =
          typeof receipt.validation?.status === "string"
            ? receipt.validation.status.toLowerCase()
            : "";
        if (!validationStatus || validationStatus === "skipped") {
          return false;
        }
        return validationStatus !== "passed";
      });

      // NOTE: `unvalidatedReceipts` are shares whose PAYMENT SUCCEEDED but whose
      // on-relay zap receipt (kind 9735) couldn't be validated. This is NOT a
      // failure: the NWC payment already returned a preimage (proof the invoice
      // was paid), and the 9735 is supplementary — the recipient's service may
      // publish it to relays we don't watch, or late, or not at all. Treating it
      // as an error wrongly told users a successful zap had failed. So we report
      // SUCCESS and only append a soft, non-alarming note that the receipt
      // couldn't be confirmed on relays.
      this.videoModal?.renderZapReceipts(receipts, {
        partial: unvalidatedReceipts.length > 0,
      });

      const creatorShare = context.shares.creatorShare;
      const platformShare = context.shares.platformShare;
      let summary = platformShare
        ? `Sent ${context.shares.total} sats (creator ${creatorShare}, platform ${platformShare}).`
        : `Sent ${context.shares.total} sats to the creator.`;
      if (unvalidatedReceipts.length) {
        summary +=
          " Payment went through; couldn't confirm the zap receipt on relays.";
      }
      this.videoModal?.setZapStatus(summary, "success");
      this.notifySuccess("Zap sent successfully!");

      // Optimistically bump the video's zap total by the amount sent (both the
      // creator and platform shares are tagged to the video, so the eventual
      // relay total equals context.shares.total). Badge updates instantly.
      // Also forward the per-share proof (bolt11 + preimage + zap request) so
      // the app can publish preimage-verified bitvid zap tallies
      // (docs/zap-tally-plan.md §5.4). Only settled shares with a preimage.
      if (this.callbacks.onZapSuccess) {
        try {
          const shares = receipts
            .filter(
              (r) =>
                r &&
                (r.status === "success" || !r.status) &&
                typeof r.preimage === "string" &&
                r.preimage,
            )
            .map((r) => ({
              recipientType: r.recipientType || "creator",
              amountSats: Math.max(0, Math.round(Number(r.amount) || 0)),
              bolt11:
                typeof r.invoice?.invoice === "string" ? r.invoice.invoice : "",
              preimage: r.preimage,
              zapRequest: typeof r.zapRequest === "string" ? r.zapRequest : "",
            }))
            .filter((s) => s.bolt11 && s.zapRequest && s.amountSats > 0);
          this.callbacks.onZapSuccess({
            video: context.video,
            sats: Math.max(0, Math.round(Number(context?.shares?.total) || 0)),
            shares,
          });
        } catch (error) {
          userLogger.warn("[zap] onZapSuccess hook failed:", error);
        }
      }

      this.resetRetryState();
      this.modalZapCommentValue = "";
      // Reset the whole form (amount + comment) after a successful send, matching
      // the validation-warning terminal path above. Previously this only cleared
      // the comment via setZapComment, leaving the form in a half-reset state
      // inconsistent with the other post-send paths and the modal's reset API.
      this.videoModal?.resetZapForm({ amount: "", comment: "" });
      this.videoModal?.setZapCompleted(true);
      this.applyDefaultAmount();
    } catch (error) {
      this.handleZapError({ key, error, amount: roundedAmount, comment: trimmedComment, walletSettings });
    } finally {
      tipOver();
      this.modalZapInFlight = false;
      this.videoModal?.setZapPending(false);
    }
  }

  handleWalletLink() {
    if (this.requestWalletPane) {
      Promise.resolve()
        .then(() => this.requestWalletPane())
        .catch((error) => {
          userLogger.error("Failed to open wallet pane:", error);
        });
    }
  }

  /** Internal helpers **/

  resetFeedback() {
    if (!this.videoModal) {
      return;
    }
    this.videoModal.setZapCompleted(false);
    this.videoModal.setZapStatus("", "neutral");
    this.videoModal.clearZapReceipts();
    this.videoModal.setZapRetryPending(false);
    this.videoModal.setZapPending(false);
  }

  applyDefaultAmount() {
    if (!mayForgetTip(this.modalZapRetryState)) {
      return; // The form shows what is open.
    }
    const settings = this.getActiveNwcSettings();
    let defaultAmount = 0;
    if (Number.isFinite(settings?.defaultZap) && settings.defaultZap > 0) {
      defaultAmount = Math.max(0, Math.round(settings.defaultZap));
    }
    this.modalZapAmountValue = defaultAmount;
    if (this.videoModal) {
      this.videoModal.setZapAmount(defaultAmount || "");
    }
    this.updateSplitSummary();
  }

  updateSplitSummary() {
    if (!this.videoModal || !mayForgetTip(this.modalZapRetryState)) {
      return;
    }

    const amount = Math.max(0, Math.round(Number(this.modalZapAmountValue || 0)));
    const creatorAddress = this.getCurrentVideo()?.lightningAddress || "";
    const platformAddress = getCachedPlatformLightningAddress();
    this.videoModal.setZapSplitSummary(
      describeZapSplit({
        shares: calculateZapShares(amount),
        creatorAddress,
        platformAddress,
        creatorMin: formatMinRequirement(
          getCachedLightningEntry(creatorAddress)?.metadata
        ),
        platformMin: formatMinRequirement(
          getCachedLightningEntry(platformAddress)?.metadata
        ),
      })
    );
  }

  readAddress(pubkey) {
    const read = this.payments?.readCreatorAddress || readCreatorAddress;
    return read(pubkey);
  }

  /** The address the creator signed takes the place of the one shown so far. */
  takeOverAddress(video, address) {
    video.lightningAddress = address || null;
    if (video === this.getCurrentVideo()) {
      this.updateSplitSummary();
    }
  }

  async preloadLightningMetadata() {
    const platformAddress = await this.loadPlatformAddress();
    this.updateSplitSummary();

    const video = this.getCurrentVideo();
    if (video?.lightningAddress) {
      try {
        this.takeOverAddress(video, await this.readAddress(video.pubkey));
      } catch (error) {
        // Sending asks again, and says so if it still can't be checked.
        devLogger.warn("[zap] Couldn't check the creator's address yet:", error);
      }
    }

    const lightningAddress = this.getCurrentVideo()?.lightningAddress || "";
    if (lightningAddress) {
      try {
        const entry = await fetchLightningMetadata(lightningAddress);
        // Reachable from the browser. If the host doesn't advertise Nostr zaps,
        // a payment may still go through but won't yield a zap receipt — note it.
        if (entry?.metadata && entry.metadata.allowsNostr === false) {
          this.showHint(
            "This creator's Lightning host doesn't advertise Nostr zaps — a payment may not produce a zap receipt.",
            "warning",
          );
        }
      } catch (error) {
        devLogger.warn("[zap] Failed to preload creator metadata:", error);
        // Passive heads-up to the zapper: if WE can't reach the creator's LNURL
        // host from the browser, the actual zap will fail the same way. Surface it
        // up front so they aren't surprised mid-send. (sendZap overwrites this with
        // its own status once they try.)
        if (error?.code === "lnurl-unreachable") {
          this.showHint(
            "This creator's Lightning address can't be reached from a browser (its host may be " +
              "offline or blocking browser requests), so zapping them on bitvid may fail.",
            "warning",
          );
        }
      }
    }

    const amount = Math.max(0, Math.round(Number(this.modalZapAmountValue || 0)));
    if (!amount) {
      return;
    }

    const shares = calculateZapShares(amount);
    if (shares.platformShare > 0 && platformAddress) {
      try {
        await fetchLightningMetadata(platformAddress);
      } catch (error) {
        devLogger.warn("[zap] Failed to preload platform metadata:", error);
      }
    }
  }

  // Known before the tipper sends, so the summary can say when a channel is
  // paid at bitvid's own address.
  async loadPlatformAddress() {
    if (!getCachedPlatformLightningAddress()) {
      try {
        const address = await getPlatformLightningAddress({
          forceRefresh: false,
        });
        setCachedPlatformLightningAddress(address || "");
      } catch (error) {
        devLogger.warn("[zap] Failed to load platform Lightning address:", error);
      }
    }
    return getCachedPlatformLightningAddress();
  }

  getWalletSettingsOrPrompt() {
    const settings = this.getActiveNwcSettings();
    const normalizedUri =
      typeof settings?.nwcUri === "string" ? settings.nwcUri.trim() : "";
    if (!normalizedUri) {
      this.notifyError("Connect a Lightning wallet to send zaps.");
      if (this.requestWalletPane) {
        this.handleWalletLink();
      }
      return null;
    }
    return {
      ...settings,
      nwcUri: normalizedUri,
    };
  }

  createDependencies({ creatorEntry, creatorAddress, platformEntry, shares, shareTracker }) {
    const summarizeTracker = (tracker) =>
      Array.isArray(tracker)
        ? tracker.map((entry) => ({
            type: entry?.type || "unknown",
            status: entry?.status || "unknown",
            amount:
              Number.isFinite(entry?.amount) && entry.amount >= 0
                ? entry.amount
                : undefined,
            address: entry?.address || undefined,
            hasPayment: Boolean(entry?.payment),
            errorMessage:
              typeof entry?.error?.message === "string"
                ? entry.error.message
                : entry?.error
                ? String(entry.error)
                : undefined,
          }))
        : undefined;
    const logZapError = (stage, details, error) => {
      const summary = {
        stage,
        shareType: details?.shareType,
        address: details?.address,
        amount:
          Number.isFinite(details?.amount) && details.amount >= 0
            ? details.amount
            : undefined,
        overrideFee:
          typeof details?.overrideFee === "number"
            ? details.overrideFee
            : undefined,
        commentLength:
          typeof details?.comment === "string"
            ? details.comment.length
            : undefined,
        wallet:
          details?.walletSettings
            ? {
                hasUri: Boolean(details.walletSettings.nwcUri),
                type:
                  details.walletSettings.type ||
                  details.walletSettings.name ||
                  details.walletSettings.client ||
                  undefined,
              }
            : undefined,
        shares: details?.context?.shares
          ? {
              total: details.context.shares.total,
              creator: details.context.shares.creatorShare,
              platform: details.context.shares.platformShare,
            }
          : undefined,
        tracker: summarizeTracker(details?.tracker),
        retryAttempt:
          Number.isInteger(details?.retryAttempt) && details.retryAttempt >= 0
            ? details.retryAttempt
            : undefined,
      };
      userLogger.error("[zap] Modal zap failure", summary, error);
    };

    const lightningAddress = creatorAddress;
    const creatorKey = normalizeLightningAddressKey(
      creatorEntry?.address || lightningAddress
    );
    const platformKey = normalizeLightningAddressKey(
      platformEntry?.address || getCachedPlatformLightningAddress()
    );

    const ensureWalletFn =
      typeof this.payments?.ensureWallet === "function"
        ? (options) => this.payments.ensureWallet(options)
        : (options) => ensureWalletDefault(options);
    const sendPaymentFn =
      typeof this.payments?.sendPayment === "function"
        ? (bolt11, params) => this.payments.sendPayment(bolt11, params)
        : (bolt11, params) => sendPaymentDefault(bolt11, params);
    const resetWalletClientFn =
      typeof this.payments?.resetWalletClient === "function"
        ? () => this.payments.resetWalletClient()
        : () => resetWalletClientDefault();

    let activeShare = null;

    return {
      lnurl: {
        resolveLightningAddress: (value) => {
          const normalized = normalizeLightningAddressKey(value);
          if (normalized && normalized === creatorKey) {
            activeShare = "creator";
            if (creatorEntry?.resolved) {
              return { ...creatorEntry.resolved };
            }
          } else if (normalized && normalized === platformKey) {
            activeShare = "platform";
            if (platformEntry?.resolved) {
              return { ...platformEntry.resolved };
            }
          } else {
            activeShare = null;
          }

          const resolved = resolveLightningAddress(value);
          if (normalized) {
            rememberLightningMetadata({
              key: normalized,
              address: resolved.address || value,
              resolved,
              fetchedAt: Date.now(),
            });
          }
          return resolved;
        },
        fetchPayServiceData: async (url) => {
          const cached = getCachedMetadataByUrl(url);
          if (cached?.metadata && isMetadataEntryFresh(cached)) {
            return cached.metadata;
          }

          const metadata = await fetchPayServiceData(url);
          if (cached) {
            rememberLightningMetadata({
              ...cached,
              metadata,
              fetchedAt: Date.now(),
            });
          }
          return metadata;
        },
        validateInvoiceAmount,
        requestInvoice,
      },
      wallet: {
        ensureWallet: async (options) => {
          try {
            return await ensureWalletFn(options);
          } catch (error) {
            logZapError(
              "wallet.ensureWallet",
              {
                tracker: shareTracker,
                context: { shares },
                walletSettings: options?.settings,
              },
              error
            );
            throw error;
          }
        },
        sendPayment: async (bolt11, params) => {
          const shareType = activeShare || "unknown";
          const amount =
            shareType === "platform"
              ? shares.platformShare
              : shares.creatorShare;
          const address =
            shareType === "platform"
              ? platformEntry?.address || getCachedPlatformLightningAddress()
              : creatorEntry?.address || lightningAddress;
        try {
          const payment = await sendPaymentFn(bolt11, params);
          if (Array.isArray(shareTracker)) {
            shareTracker.push({
              type: shareType,
                status: "success",
                amount,
                address,
                payment,
            });
          }
          return payment;
        } catch (error) {
          const allowanceExhausted = isZapAllowanceExhaustedError(error);
          if (allowanceExhausted) {
            error.__zapAllowanceExhausted = true;
          }
          if (Array.isArray(shareTracker)) {
            shareTracker.push({
              type: shareType,
              status: "error",
              amount,
              address,
              error,
              allowanceExhausted,
            });
          }
          if (
            typeof error?.message === "string" &&
            error.message.toLowerCase().includes("timed out")
            ) {
              try {
                resetWalletClientFn();
              } catch (resetError) {
                devLogger.warn(
                  "[zap] Failed to reset wallet client after timeout",
                  resetError
                );
              }
            }
            logZapError(
              "wallet.sendPayment",
              {
                shareType,
                amount,
                address,
                tracker: shareTracker,
                context: { shares },
              },
              error
            );
            throw error;
          } finally {
            activeShare = null;
          }
        },
      },
      platformAddress: {
        getPlatformLightningAddress: async () => {
          if (platformEntry?.address) {
            return platformEntry.address;
          }
          const cachedAddress = getCachedPlatformLightningAddress();
          if (cachedAddress) {
            return cachedAddress;
          }
          const fallback = await getPlatformLightningAddress({
            forceRefresh: false,
          });
          setCachedPlatformLightningAddress(fallback || "");
          return fallback;
        },
      },
    };
  }

  async prepareLightningContext({ video, amount, overrideFee = null }) {
    let lightningAddress = video?.lightningAddress || "";
    if (!lightningAddress) {
      throw new Error("This creator has not configured a Lightning address yet.");
    }
    // Only bitvid's part is left: the creator has been paid already.
    if (calculateZapShares(amount, overrideFee).creatorShare > 0) {
      lightningAddress = await addressForTip({
        pubkey: video.pubkey,
        shown: lightningAddress,
        platformAddress: getCachedPlatformLightningAddress(),
        onRead: (address) => this.takeOverAddress(video, address),
        readAddress: (pubkey) => this.readAddress(pubkey),
      });
    }

    const shares = resolveSharesForAddresses(
      calculateZapShares(amount, overrideFee),
      {
        creatorAddress: lightningAddress,
        platformAddress: getCachedPlatformLightningAddress(),
      },
    );
    if (!shares.total) {
      throw new Error("Enter a zap amount greater than zero.");
    }

    // Name WHICH address failed: LNURL servers return opaque reasons like
    // "Could not get user information", and without the address the creator's
    // (fine) address gets blamed for a broken platform-fee address.
    let creatorEntry;
    try {
      creatorEntry = await fetchLightningMetadata(lightningAddress);
    } catch (error) {
      const detail =
        error?.message || "Unable to load this creator's Lightning info.";
      throw new Error(
        `Creator Lightning address (${lightningAddress}): ${detail}`,
      );
    }
    if (shares.creatorShare > 0) {
      try {
        validateInvoiceAmount(creatorEntry.metadata, shares.creatorShare);
      } catch (error) {
        const detail = error?.message || "Unable to validate creator share.";
        throw new Error(`Creator share error: ${detail}`);
      }
    }

    let platformEntry = null;
    let platformAddress = "";
    if (shares.platformShare > 0) {
      platformAddress = getCachedPlatformLightningAddress();
      if (!platformAddress) {
        platformAddress = await getPlatformLightningAddress({
          forceRefresh: false,
        });
        setCachedPlatformLightningAddress(platformAddress || "");
      }
      if (!platformAddress) {
        throw new Error("Platform Lightning address is unavailable.");
      }

      try {
        platformEntry = await fetchLightningMetadata(platformAddress);
      } catch (error) {
        const detail =
          error?.message || "Unable to load the platform's Lightning info.";
        throw new Error(
          `Platform fee Lightning address (${platformAddress}): ${detail}`,
        );
      }
      try {
        validateInvoiceAmount(platformEntry.metadata, shares.platformShare);
      } catch (error) {
        const detail = error?.message || "Unable to validate platform share.";
        throw new Error(`Platform share error: ${detail}`);
      }
    }

    this.updateSplitSummary();

    return {
      shares,
      video,
      creatorAddress: lightningAddress,
      creatorEntry,
      platformEntry,
      platformAddress,
    };
  }

  getVideoEvent(video, lightningAddress) {
    return {
      kind: typeof video.kind === "number" ? video.kind : 0,
      id: typeof video.id === "string" ? video.id : "",
      pubkey: typeof video.pubkey === "string" ? video.pubkey : "",
      tags: Array.isArray(video.tags) ? [...video.tags] : [],
      content: typeof video.content === "string" ? video.content : "",
      created_at: Number.isFinite(video.created_at)
        ? video.created_at
        : Math.floor(Date.now() / 1000),
      lightningAddress,
    };
  }

  async runZapAttempt({ amount, overrideFee = null, walletSettings, comment }) {
    const settings = walletSettings || this.getWalletSettingsOrPrompt();
    if (!settings) {
      return null;
    }

    // The tip is for the video it was pressed on, also if another opens meanwhile.
    const video = this.getCurrentVideo() || {};
    let context;
    try {
      context = await this.prepareLightningContext({
        video,
        amount,
        overrideFee,
      });
    } catch (error) {
      userLogger.error(
        "[zap] Modal lightning context failed",
        {
        amount,
        overrideFee,
        commentLength: typeof comment === "string" ? comment.length : undefined,
        wallet: {
        hasUri: Boolean(settings?.nwcUri),
        type:
        settings?.type || settings?.name || settings?.client || undefined,
        },
        },
        error
      );
      throw error;
    }
    const shareTracker = [];
    const dependencies = this.createDependencies({
      ...context,
      shareTracker,
    });
    const videoEvent = this.getVideoEvent(video, context.creatorAddress);

    let previousOverride;
    const hasGlobal = typeof globalThis !== "undefined";
    if (hasGlobal && typeof overrideFee === "number" && Number.isFinite(overrideFee)) {
      previousOverride = globalThis.__BITVID_PLATFORM_FEE_OVERRIDE__;
      globalThis.__BITVID_PLATFORM_FEE_OVERRIDE__ = overrideFee;
    }

    try {
      const result = await this.splitAndZap(
        {
          videoEvent,
          amountSats: context.shares.total,
          comment: typeof comment === "string" ? comment : "",
          walletSettings: settings,
        },
        dependencies
      );
      return { context, result, shareTracker };
    } catch (error) {
      if (Array.isArray(shareTracker) && shareTracker.length) {
        error.__zapShareTracker = shareTracker;
      }
      userLogger.error(
        "[zap] splitAndZap failed",
        {
          amount,
          overrideFee,
          commentLength: typeof comment === "string" ? comment.length : undefined,
          wallet: {
            hasUri: Boolean(settings?.nwcUri),
            type:
              settings?.type || settings?.name || settings?.client || undefined,
          },
          shares: {
            total: context?.shares?.total,
            creator: context?.shares?.creatorShare,
            platform: context?.shares?.platformShare,
          },
          tracker: Array.isArray(shareTracker)
            ? shareTracker.map((entry) => ({
                type: entry?.type || "unknown",
                status: entry?.status || "unknown",
                amount: entry?.amount,
                address: entry?.address,
                errorMessage:
                  typeof entry?.error?.message === "string"
                    ? entry.error.message
                    : entry?.error
                    ? String(entry.error)
                    : undefined,
              }))
            : undefined,
        },
        error
      );
      throw error;
    } finally {
      if (hasGlobal && typeof overrideFee === "number" && Number.isFinite(overrideFee)) {
        if (typeof previousOverride === "number") {
          globalThis.__BITVID_PLATFORM_FEE_OVERRIDE__ = previousOverride;
        } else if (
          globalThis &&
          Object.prototype.hasOwnProperty.call(globalThis, "__BITVID_PLATFORM_FEE_OVERRIDE__")
        ) {
          delete globalThis.__BITVID_PLATFORM_FEE_OVERRIDE__;
        }
      }
    }
  }

  async executeRetry({ key, rest, walletSettings, comment }) {
    const video = this.getCurrentVideo();
    const { shares } = rest;
    this.videoModal?.setZapStatus(
      rest.unclear
        ? "Asking your wallet about the last payment…"
        : `Retrying failed share(s): ${this.summarizeShares(shares)}`,
      "warning"
    );
    this.videoModal?.clearZapReceipts();

    const sendPayment = this.payments?.sendPayment || sendPaymentDefault;
    const { receipts: aggregatedReceipts, rest: left, error, share: stopped } = await payOpenTip(rest, {
      payAgain: (share) => payInvoiceAgain(share, { sendPayment, settings: walletSettings }),
      payAnew: (share) =>
        this.runZapAttempt({
          amount: share.amount,
          overrideFee: share.type === "platform" ? 100 : 0,
          walletSettings,
          comment: rest.comment || comment || "",
        }),
    });
    if (left) {
      userLogger.error(
        "[zap] Modal zap retry failed",
        { shareType: stopped.type || "unknown", amount: stopped.amount, address: stopped.address },
        error
      );
      this.rememberTip(key, left, rest.comment || comment);
      this.videoModal?.renderZapReceipts([...aggregatedReceipts, { ...stopped, status: "error", error }], {
        partial: true,
      });
      this.showTipStopped(key, describeOpenTip(left, error));
      return null;
    }
    keepTip(key, null);

    if (aggregatedReceipts.length) {
      this.videoModal?.renderZapReceipts(aggregatedReceipts, { partial: false });
    }

    const total = shares.reduce((sum, share) => {
      const value = Math.max(0, Math.round(Number(share.amount) || 0));
      return sum + value;
    }, 0);
    const successMessage = rest.unclear
      ? describePaidRest(rest)
      : total > 0
        ? `Retried ${total} sats successfully.`
        : "Retried zap shares successfully.";
    this.videoModal?.setZapStatus(successMessage, "success");
    this.notifySuccess("Zap shares retried successfully!");

    // Retried shares also bump the badge + publish verified tallies (same hook
    // as the main path; docs/zap-tally-plan.md §5.4). Best-effort.
    if (this.callbacks.onZapSuccess) {
      try {
        const shareProof = aggregatedReceipts
          .filter(
            (r) =>
              r &&
              (r.status === "success" || !r.status) &&
              typeof r.preimage === "string" &&
              r.preimage,
          )
          .map((r) => ({
            recipientType: r.recipientType || "creator",
            amountSats: Math.max(0, Math.round(Number(r.amount) || 0)),
            bolt11:
              typeof r.invoice?.invoice === "string" ? r.invoice.invoice : "",
            preimage: r.preimage,
            zapRequest: typeof r.zapRequest === "string" ? r.zapRequest : "",
          }))
          .filter((s) => s.bolt11 && s.zapRequest && s.amountSats > 0);
        this.callbacks.onZapSuccess({
          video,
          sats: total,
          shares: shareProof,
        });
      } catch (error) {
        userLogger.warn("[zap] onZapSuccess hook failed (retry):", error);
      }
    }

    this.resetRetryState();
    return true;
  }

  /** Asks before a new payment for a part that may have been paid already. */
  async maySendAgain(key, rest) {
    const again = await this.videoModal?.askZapAgain?.(describeUnclearTip(rest));
    if (key !== this.getTipKey()) {
      return false;
    }
    if (again === false) {
      this.dropTip(key);
    }
    return again === true;
  }

  /** The person lets go of what is open. The form is free for a new tip. */
  dropTip(key) {
    keepTip(key, null);
    this.resetRetryState();
    this.modalZapCommentValue = "";
    this.videoModal?.resetZapForm({ amount: "", comment: "" });
    this.applyDefaultAmount();
    this.videoModal?.setZapStatus(TIP_DROPPED_MESSAGE, "neutral");
  }

  /** Keeps what is open of a tip for its own video, whichever is shown by now. */
  rememberTip(key, rest, comment = "") {
    const state = { ...rest, comment: comment || "" };
    keepTip(key, state);
    if (key === this.getTipKey()) {
      this.markRetryPending(state);
    }
  }

  showTipStopped(key, message) {
    const rest = keptTip(key);
    if (rest) {
      rest.message = message;
    }
    if (key === this.getTipKey()) {
      this.videoModal?.setZapStatus(message, "warning");
    }
    this.notifyError(message);
  }

  summarizeShares(shares) {
    const labels = { platform: "Platform", creator: "Creator" };
    return shares.map((share) => `${labels[share.type] || "Lightning"} ${share.amount} sats`).join(", ");
  }

  markRetryPending(rest) {
    if (!rest.shares.length) {
      this.resetRetryState();
      return;
    }
    this.modalZapRetryState = rest;
    const mayChange = mayForgetTip(rest);
    this.videoModal?.setZapRetryPending(mayChange, { summary: this.summarizeShares(rest.shares) });
    if (!mayChange) {
      const key = this.getTipKey();
      this.videoModal?.showOpenZap?.(openAmount(rest), () => this.dropTip(key));
      this.videoModal?.setZapSplitSummary(describeOpenParts(rest));
    }
  }

  resetRetryState() {
    this.modalZapRetryState = null;
    this.videoModal?.showOpenZap?.(null);
    this.videoModal?.setZapRetryPending(false);
  }

  handleZapError({ key, error, amount, comment, walletSettings }) {
    const tracker = Array.isArray(error?.__zapShareTracker)
      ? error.__zapShareTracker
      : [];
    userLogger.error(
      "[zap] Modal zap attempt failed",
      {
        amount,
        commentLength: typeof comment === "string" ? comment.length : undefined,
        wallet: {
          hasUri: Boolean(walletSettings?.nwcUri),
          type:
            walletSettings?.type ||
            walletSettings?.name ||
            walletSettings?.client ||
            undefined,
        },
        tracker: tracker.map((entry) => ({
          type: entry?.type || "unknown",
          status: entry?.status || "unknown",
          amount: entry?.amount,
          address: entry?.address,
          errorMessage:
            typeof entry?.error?.message === "string"
              ? entry.error.message
              : entry?.error
              ? String(entry.error)
              : undefined,
        })),
        retryPending: Array.isArray(this.modalZapRetryState?.shares)
          ? this.modalZapRetryState.shares.length
          : 0,
      },
      error
    );
    if (tracker.length) {
      this.videoModal?.renderZapReceipts(tracker, { partial: true });
    }

    const failureShares = tracker.filter(
      (entry) => entry && entry.status !== "success" && entry.amount > 0
    );
    const allowanceExhausted =
      isZapAllowanceExhaustedError(error) ||
      failureShares.some((share) =>
        isZapAllowanceExhaustedError(share?.error)
      );
    const partPaid = tracker.length > failureShares.length;
    const open = openTip(failureShares, partPaid);
    if (failureShares.length && !mayForgetTip(open)) {
      // A part was paid, or may have been: what is open stays open.
      this.rememberTip(key, open, comment);
      this.showTipStopped(key, describeOpenTip(open, error));
      return;
    }
    if (allowanceExhausted) {
      this.resetRetryState();
    }

    if (failureShares.length) {
      if (allowanceExhausted) {
        const allowanceShare = failureShares.find((share) =>
          isZapAllowanceExhaustedError(share?.error)
        );
        const allowanceSource = isZapAllowanceExhaustedError(error)
          ? error
          : allowanceShare?.error;
        const allowanceMessage = buildZapAllowanceExhaustedMessage(
          allowanceSource
        );
        this.videoModal?.setZapStatus(allowanceMessage, "error");
        this.notifyError(allowanceMessage);
      } else {
        this.rememberTip(key, open, comment);
        const summary = failureShares
          .map((share) => {
            const label =
              share.type === "platform"
                ? "Platform"
                : share.type === "creator"
                ? "Creator"
                : "Lightning";
            return `${label} ${share.amount} sats`;
          })
          .join(", ");
        const statusMessage = `Zap failed. Press Send again to retry: ${summary}.`;
        this.videoModal?.setZapStatus(statusMessage, "error");
        this.notifyError(error?.message || statusMessage);
      }
    } else {
      this.resetRetryState();
      if (allowanceExhausted) {
        const allowanceMessage = buildZapAllowanceExhaustedMessage(error);
        this.videoModal?.setZapStatus(allowanceMessage, "error");
        this.notifyError(allowanceMessage);
      } else {
        const message = error?.message || "Zap failed. Please try again.";
        this.videoModal?.setZapStatus(message, "error");
        this.notifyError(message);
      }
    }
  }

  notifySuccess(message) {
    if (this.callbacks.onSuccess) {
      this.callbacks.onSuccess(message);
    }
  }

  notifyError(message) {
    if (this.callbacks.onError) {
      this.callbacks.onError(message);
    }
  }
}
