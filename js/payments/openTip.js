// js/payments/openTip.js
//
// What is still open of a tip that stopped half way. Both tip forms use it:
// "Send" again pays only that. A part that may have been paid is sent with the
// same invoice while that is valid, and after that only when the person says so.

import { getPubkey } from "../state/appState.js";
import { isUnclearPayment, MAYBE_PAID_MESSAGE } from "./paymentOutcome.js";
import { isZapAllowanceExhaustedError } from "./zapSharedState.js";
import { assertRetriedSharePaid } from "./zapSplitRules.js";

const kept = new Map(); // account and what was tipped -> what is open, for this visit
const underWay = new Set(); // the same keys, while their tip is being sent

export const TIP_UNDER_WAY_MESSAGE = "Your last tip here is still on its way.";

/**
 * @param {Array} shares - the parts that weren't paid, each with its `error`.
 * @param {boolean} paid - whether another part of the same tip was paid.
 */
export function openTip(shares, paid = false) {
  const open = (Array.isArray(shares) ? shares : [])
    .filter((share) => share?.amount > 0)
    .map((share) => ({
      ...share,
      unclear: share.unclear ?? isUnclearPayment(share.error),
      kept: share.kept ?? share.error?.kept,
    }));
  return { shares: open, paid: Boolean(paid), unclear: open.some((share) => share.unclear) };
}

/** What is open of a tip stays until it is paid, unless nothing of the tip was paid. */
export const mayForgetTip = (rest) => !(rest?.paid || rest?.unclear);

/** The place of a tip: this account's, for this video or channel. */
export const tipKey = (target) => `${getPubkey() || ""}|${target || ""}`;
export const keptTip = (key) => kept.get(key) || null;
export function keepTip(key, rest) {
  if (rest && !mayForgetTip(rest)) kept.set(key, rest);
  else kept.delete(key);
}

/**
 * One tip at a time for each place, also when its form was closed and opened again.
 * @returns {(() => void)|null} call it when the tip is over; null while another runs.
 */
export function startTip(key) {
  if (underWay.has(key)) return null;
  underWay.add(key);
  return () => underWay.delete(key);
}

const canUseAgain = (share) => share.kept?.expiresAt > Date.now() / 1000;

/** True when the invoice is over: only the person can say whether a new one is right. */
export const asksFirst = (rest) => Boolean(rest?.shares.some((share) => share.unclear && !canUseAgain(share)));

const LIMIT_REACHED = "Your wallet's limit is reached.";

/** The line when the wallet's limit stopped a tip. `paid`: whether the creator was paid. */
export const describeLimit = (paid) =>
  `${paid ? "The creator was paid." : "Nothing was sent."} ${LIMIT_REACHED} Raise it, then press Send again.`;

const sats = (share) => `${share.type === "platform" ? "bitvid's" : "The creator's"} ${share.amount} sats`;

/** The question before a new payment for a part that may have been paid already. */
export function describeTipAgain(rest) {
  const share = rest.shares.find((entry) => entry.unclear);
  const also = rest.shares.find((entry) => entry !== share && entry.type === "platform");
  return `${sats(share)} may have been paid already. Look in your wallet first.${
    also ? ` "Send it again" also sends ${sats(also)}.` : ""
  }`;
}

/** The line about what is open, for a tip of which a part may have been paid. */
export function describeUnclearTip(rest) {
  const share = rest.shares.find((entry) => entry.unclear);
  const reason = isZapAllowanceExhaustedError(share.error)
    ? LIMIT_REACHED
    : (share.error?.message || "").replace(/([^.!?])$/, "$1.");
  const message = isUnclearPayment(share.error)
    ? share.error.message
    : `${reason} ${MAYBE_PAID_MESSAGE}`.trim();
  return rest.paid ? `The creator was paid. bitvid's part isn't clear. ${message}` : message;
}

/** What the form shows in the place of who gets what. */
export function describeOpenParts(rest) {
  const list = (unclear) =>
    rest.shares
      .filter((share) => share.unclear === unclear)
      .map((share) => `${share.type === "platform" ? "bitvid's" : "the creator's"} ${share.amount} sats`)
      .join(" and ");
  const [unclear, open] = [list(true), list(false)];
  return [unclear && `Not clear yet: ${unclear}.`, open && `Still open: ${open}.`].filter(Boolean).join(" ");
}

export const openAmount = (rest) => rest.shares.reduce((sum, share) => sum + share.amount, 0);

export const TIP_DROPPED_MESSAGE = "Nothing more is sent.";

/** The line when what was open is paid by now. */
export function describePaidRest(rest) {
  const all = rest.shares.some((share) => share.type === "platform");
  return `The creator was paid${all ? ", and bitvid's part too" : ""}.`;
}

/** The line under a tip that stopped half way. */
export function describeOpenTip(rest, error) {
  if (rest.unclear) return describeUnclearTip(rest);
  if (isZapAllowanceExhaustedError(error)) return describeLimit(rest.paid);
  const reason = error?.message || "Retry failed.";
  return `${rest.paid ? "The creator was paid. " : ""}${reason} Press Send again to retry what is left.`;
}

/** The same invoice once more. Resolves to its receipt when it is paid by now. */
export async function payInvoiceAgain(share, { sendPayment, settings }) {
  const { invoice, amountSats, zapRequest, lnurl } = share.kept;
  const payment = await sendPayment(invoice, { settings, amountSats, zapRequest, lnurl, again: true });
  return {
    recipientType: share.type,
    address: share.address,
    amount: share.amount,
    invoice: { invoice },
    payment,
    preimage: payment?.result?.preimage || null,
    zapRequest,
    status: "success",
  };
}

/**
 * Pays what is open, the creator's part first, and stops at a part that isn't paid.
 * @param {object} rest - from `openTip`.
 * @param {object} how
 * @param {(share: object) => Promise<object>} how.payAgain - the same invoice, to a receipt.
 * @param {(share: object) => Promise<object>} how.payAnew - a new attempt for one part.
 * @returns {Promise<{receipts: Array, rest: object|null, error?: Error, share?: object}>}
 */
export async function payOpenTip(rest, { payAgain, payAnew }) {
  const receipts = [];
  for (const [index, share] of rest.shares.entries()) {
    const same = share.unclear && canUseAgain(share);
    try {
      if (same) {
        receipts.push(await payAgain(share));
      } else {
        const attempt = await payAnew(share);
        if (!attempt) throw new Error("Nothing was sent.");
        assertRetriedSharePaid(attempt);
        receipts.push(...(attempt.result?.receipts || []));
      }
    } catch (error) {
      // Of the same invoice the wallet can say that it wasn't paid. A new one
      // says nothing about the one before it.
      const left = {
        ...share,
        error,
        unclear: same ? !error.notPaid : share.unclear || isUnclearPayment(error),
        kept: error.kept ?? share.kept,
      };
      return {
        receipts,
        share,
        error,
        rest: openTip([left, ...rest.shares.slice(index + 1)], rest.paid || index > 0),
      };
    }
  }
  return { receipts, rest: null };
}
