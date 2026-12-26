// js/payments/paymentOutcome.js
//
// What is known about a payment when the wallet gave no answer to it, or an
// error. It may have been paid all the same, so the wallet is asked about that
// very invoice (`lookup_invoice`, NIP-47). Sending the same invoice again is
// safe while it is valid: it can be paid only once.

import { isZapAllowanceExhaustedError } from "./zapSharedState.js";

const LOOKUPS = 3;
const LOOKUP_PAUSE_MS = 2000;
const DEFAULT_EXPIRY_SECONDS = 3600; // BOLT 11, for an invoice that doesn't say.
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

// With these the wallet says that it didn't begin to pay.
const REFUSED = new Set([
  "INSUFFICIENT_BALANCE",
  "QUOTA_EXCEEDED",
  "RESTRICTED",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "NOT_IMPLEMENTED",
  "UNSUPPORTED_ENCRYPTION",
]);
const UNANSWERED = new Set(["Wallet request timed out.", "Wallet connection closed."]);

const LOOK_FIRST = "The payment may have gone through. Look in your wallet before you press Send again.";
export const PAYMENT_UNANSWERED_MESSAGE = `Your wallet didn't answer. ${LOOK_FIRST}`;
export const PAYMENT_PROBLEM_MESSAGE = `Your wallet reported a problem. ${LOOK_FIRST}`;
export const MAYBE_PAID_MESSAGE = "Your wallet may have paid this already. Look there first.";
export const NOT_PAID_MESSAGE = "Your wallet says this wasn't paid.";

export const isUnanswered = (error) => UNANSWERED.has(error?.message);

/** True when the wallet refused before it began to pay. */
export const isRefusal = (error) =>
  REFUSED.has(String(error?.code || "").trim().toUpperCase()) || isZapAllowanceExhaustedError(error);

/** True when the wallet refuses an invoice because it has been paid. */
export const saysAlreadyPaid = (error) => /\balready\s+(been\s+)?(paid|settled)\b/i.test(error?.message || "");

/** True when nobody can tell whether the payment behind this error was made. */
export const isUnclearPayment = (error) => error?.paymentUnclear === true;

const unclear = (message, cause) => Object.assign(new Error(message), { paymentUnclear: true, cause });

/** "paid", "not-paid", "under-way", or "" when the wallet doesn't say. */
function verdict(found) {
  const state = String(found?.state || "").toLowerCase();
  if (state === "settled" || (!state && found?.settled_at > 0)) return "paid";
  if (state === "failed" || state === "expired") return "not-paid";
  return state === "pending" || state === "accepted" ? "under-way" : "";
}

/** Whether the wallet can be asked: only when what it lists doesn't leave the question out. */
function canAsk(methods) {
  const known = String(methods || "").split(/\s+/).filter(Boolean);
  return !known.length || known.includes("lookup_invoice");
}

/**
 * Asks the wallet about an invoice whose payment ended with `error`.
 * @param {object} payment
 * @param {string} payment.invoice
 * @param {Error} payment.error - what the payment ended with.
 * @param {boolean} [payment.again] - whether this invoice was sent before.
 * @param {string} [payment.methods] - what the wallet says it can do.
 * @param {(params: object) => Promise<object>} payment.ask - one `lookup_invoice`.
 * @param {() => object|null} [payment.late] - an answer that came after all.
 * @returns {Promise<object>} the wallet's answer, when the invoice was paid. Throws otherwise.
 */
export async function findPayment({ invoice, error, again, methods, ask, late = () => null, pause = LOOKUP_PAUSE_MS }) {
  for (let turn = 0; canAsk(methods) && turn < LOOKUPS; turn += 1) {
    if (turn) await new Promise((resolve) => setTimeout(resolve, pause));
    let answer;
    try {
      answer = await ask({ invoice });
    } catch {
      break; // It can't say, or doesn't know the invoice (yet).
    }
    const outcome = verdict(answer?.result);
    if (outcome === "paid") return answer;
    if (outcome === "not-paid") {
      throw Object.assign(isUnanswered(error) ? new Error(NOT_PAID_MESSAGE) : error, { notPaid: true });
    }
  }
  if (late()) return late();
  if (isUnanswered(error)) throw unclear(PAYMENT_UNANSWERED_MESSAGE, error);
  throw unclear(again ? MAYBE_PAID_MESSAGE : PAYMENT_PROBLEM_MESSAGE, error);
}

/**
 * Before an invoice is sent again: the wallet's answer when it was paid, null when
 * it may be sent. Throws while the first payment is still under way.
 */
export async function findEarlierPayment({ invoice, methods, ask, late = () => null }) {
  if (late() || !canAsk(methods)) return late();
  let answer;
  try {
    answer = await ask({ invoice });
  } catch {
    return late();
  }
  const outcome = verdict(answer?.result);
  if (outcome === "under-way") throw unclear(MAYBE_PAID_MESSAGE);
  return outcome === "paid" ? answer : null;
}

/** When an invoice ends, in seconds. One that can't be read gets the usual hour from now. */
export function invoiceExpiry(invoice, now = Math.floor(Date.now() / 1000)) {
  const text = String(invoice || "").trim().toLowerCase();
  const words = [...text.slice(text.lastIndexOf("1") + 1)].map((letter) => BECH32.indexOf(letter));
  const number = (from, to) => words.slice(from, to).reduce((sum, word) => sum * 32 + word, 0);
  const end = words.length - 110; // The signature and the checksum.
  if (!text.startsWith("ln") || end < 7 || words.includes(-1)) return now + DEFAULT_EXPIRY_SECONDS;
  for (let at = 7; at + 3 <= end; ) {
    const length = number(at + 1, at + 3);
    if (BECH32[words[at]] === "x") return number(0, 7) + number(at + 3, at + 3 + length);
    at += 3 + length;
  }
  return number(0, 7) + DEFAULT_EXPIRY_SECONDS;
}
