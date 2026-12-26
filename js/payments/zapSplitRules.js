// js/payments/zapSplitRules.js
//
// Who gets what from a tip, and what the tipper is told about it. Shared by the
// video modal and the channel page so both say, and do, the same thing.
//
// The rule: bitvid never receives a tip, or any part of one, that the tipper
// was not told about first, and never while the creator's part is unpaid.

import { resolvePlatformFeePercent } from "./platformFee.js";
import { normalizeLightningAddressKey } from "./zapSharedState.js";

export const TIP_TERMS_URL = "#view=docs&doc=how-tips-work";

export const PLATFORM_SHARE_HELD_MESSAGE =
  "Not sent, because the creator's payment did not go through.";

export const PLATFORM_SHARE_WAITS_MESSAGE =
  "Not sent, because it isn't clear whether the creator was paid.";

export const PLATFORM_SHARE_NOT_SENT_MESSAGE =
  "The creator was paid. bitvid's part wasn't sent.";

export function isSameLightningAddress(a, b) {
  const first = normalizeLightningAddressKey(a);
  return Boolean(first) && first === normalizeLightningAddressKey(b);
}

/**
 * When a channel is paid at bitvid's own address there is nothing to split:
 * the whole amount is one payment to that address.
 */
export function resolveSharesForAddresses(
  shares,
  { creatorAddress, platformAddress } = {}
) {
  if (
    !shares ||
    !(shares.platformShare > 0) ||
    !(shares.creatorShare > 0) ||
    !isSameLightningAddress(creatorAddress, platformAddress)
  ) {
    return shares;
  }
  return { ...shares, creatorShare: shares.total, platformShare: 0 };
}

function withMinimum(text, minimum) {
  return Number.isFinite(minimum) && minimum > 0
    ? `${text} (min ${minimum})`
    : text;
}

/** The line shown under the amount, before anything is sent. */
export function describeZapSplit({
  shares,
  creatorAddress = "",
  platformAddress = "",
  creatorMin = null,
  platformMin = null,
} = {}) {
  const total = shares?.total || 0;
  if (isSameLightningAddress(creatorAddress, platformAddress)) {
    return `${
      total ? `All ${total} sats go` : "Everything you send here goes"
    } to bitvid. This channel is paid at bitvid's own address.`;
  }
  if (!total) {
    const feePercent = resolvePlatformFeePercent(null);
    return feePercent > 0
      ? `Enter an amount to see who gets what. bitvid gets ${feePercent}% of a tip.`
      : "Enter an amount. The creator gets all of it.";
  }
  const creatorText = withMinimum(
    `Creator gets ${shares.creatorShare} sats`,
    creatorMin
  );
  if (!(shares.platformShare > 0)) {
    return creatorText;
  }
  const platformText = withMinimum(
    `bitvid gets ${shares.platformShare} sats`,
    platformMin
  );
  return `${creatorText} • ${platformText}`;
}

export function isFailedReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") {
    return false;
  }
  if (typeof receipt.status === "string" && receipt.status !== "success") {
    return true;
  }
  return Boolean(receipt.error);
}

/**
 * A retry sends the unpaid parts one at a time, the creator's first. Throws when
 * a part fails again: the caller stops there and keeps that part and the ones
 * after it for the next retry, so bitvid's is not sent without the creator's.
 */
export function assertRetriedSharePaid(attempt) {
  const receipts = attempt?.result?.receipts;
  const failed = Array.isArray(receipts) ? receipts.find(isFailedReceipt) : null;
  if (!failed) {
    return;
  }
  throw failed.error instanceof Error
    ? failed.error
    : new Error("The payment did not go through.");
}

export function createTipTermsLink(doc) {
  const link = doc.createElement("a");
  link.href = TIP_TERMS_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = "text-xs text-muted underline";
  link.textContent = "How tips work";
  return link;
}
