// js/payments/zapReader.js
//
// Reads one zap out of a relay event: a NIP-57 receipt (kind 9735) or a bitvid
// zap tally (kind 30081, docs/zap-tally-plan.md). Both carry the zap request
// (kind 9734) that the payer signed. That request says who paid, what for and
// when, so it is what we read. The sats come from the invoice.
//
// Used by the zap totals (js/zapTotals.js) and the popularity chart
// (js/viewCountChart.js), so both count the same zaps.

import { ZAP_REQUEST_KIND, ZAP_TALLY_KIND } from "../nostrEventSchemas.js";
import { extractBolt11Fields, verifyBitvidZapTally } from "./zapReceiptValidator.js";

export const ZAP_RECEIPT_KIND = 9735;

// A signature check takes a few milliseconds, more on a phone. The page gets a
// turn after this long, or after this many checks.
const TURN_MS = 8;
const CHECKS_IN_A_ROW = 4;
// Answers of each checking function, by the request's exact text. Totals are
// fetched again every two minutes; the same request is checked once.
const MAX_REMEMBERED = 2000;
const answersByCheck = new WeakMap();
const NO_ANSWERS = new Map();

function answersFor(tools) {
  const check = tools?.verifyEvent;
  if (typeof check !== "function") {
    return NO_ANSWERS;
  }
  if (!answersByCheck.has(check)) {
    answersByCheck.set(check, new Map());
  }
  return answersByCheck.get(check);
}

function firstTag(event, name) {
  const tag = Array.isArray(event?.tags)
    ? event.tags.find((entry) => Array.isArray(entry) && entry[0] === name)
    : null;
  return typeof tag?.[1] === "string" ? tag[1] : "";
}

/** Whole sats an invoice asks for, or 0 when it can't be read. */
export function readInvoiceSats(bolt11, tools) {
  const getSats = tools?.nip57?.getSatoshisAmountFromBolt11;
  if (!bolt11 || typeof getSats !== "function") {
    return 0;
  }
  try {
    const sats = Math.round(Number(getSats(bolt11)));
    return Number.isFinite(sats) && sats > 0 ? sats : 0;
  } catch (error) {
    return 0;
  }
}

function readInvoice(event, tools, verifyTally) {
  if (event?.kind === ZAP_RECEIPT_KIND) {
    const bolt11 = firstTag(event, "bolt11");
    const sats = readInvoiceSats(bolt11, tools);
    const { paymentHash } = extractBolt11Fields(bolt11);
    return sats && paymentHash ? { sats, paymentHash } : null;
  }
  if (event?.kind === ZAP_TALLY_KIND && typeof verifyTally === "function") {
    try {
      const verdict = verifyTally(event, {
        getSats: tools?.nip57?.getSatoshisAmountFromBolt11,
      });
      return verdict?.ok && verdict.sats > 0 && verdict.paymentHash
        ? { sats: verdict.sats, paymentHash: verdict.paymentHash }
        : null;
    } catch (error) {
      return null;
    }
  }
  return null;
}

function parseRequest(text) {
  try {
    const request = JSON.parse(text);
    return request?.kind === ZAP_REQUEST_KIND &&
      typeof request.id === "string" &&
      Number.isSafeInteger(request.created_at) &&
      Array.isArray(request.tags)
      ? request
      : null;
  } catch (error) {
    return null;
  }
}

// What the payer zapped, as `a:`/`e:`/`p:` keys. NIP-57 allows one recipient,
// and one event, so a request that names several can't be split and is refused.
function readTargets(request) {
  const keys = [];
  for (const name of ["a", "e", "p"]) {
    const values = request.tags
      .filter((tag) => Array.isArray(tag) && tag[0] === name)
      .map((tag) => (typeof tag[1] === "string" ? tag[1].trim() : ""));
    if (values.length > 1 || (name === "p" && !values[0])) {
      return null;
    }
    if (values[0]) {
      keys.push(`${name}:${values[0]}`);
    }
  }
  return keys;
}

// Everything that can be read without checking the signature.
function readClaim(event, { tools, verifyTally = verifyBitvidZapTally }) {
  const text = firstTag(event, "description");
  const request = text ? parseRequest(text) : null;
  const keys = request ? readTargets(request) : null;
  const invoice = keys ? readInvoice(event, tools, verifyTally) : null;
  if (!invoice) {
    return null;
  }
  // NIP-57: a stated amount (msats) must be the invoice's.
  const stated = request.tags.find((tag) => Array.isArray(tag) && tag[0] === "amount");
  if (stated && Math.round(Number(stated[1]) / 1000) !== invoice.sats) {
    return null;
  }
  return {
    text,
    request,
    zap: { requestId: request.id, signedAt: request.created_at, keys, ...invoice },
  };
}

// True only when the request's id is its own hash and its signature is good.
function isSigned({ text, request }, tools) {
  if (typeof tools?.verifyEvent !== "function") {
    return false; // can't tell yet, so not remembered
  }
  const answers = answersFor(tools);
  if (answers.has(text)) {
    return answers.get(text);
  }
  let signed = false;
  try {
    signed = tools.verifyEvent(request) === true;
  } catch (error) {
    signed = false;
  }
  if (answers.size >= MAX_REMEMBERED) {
    answers.delete(answers.keys().next().value);
  }
  answers.set(text, signed);
  return signed;
}

/**
 * The zaps that count among many events, letting the page run in between.
 * `wants(keys)` skips the check for zaps nobody asked about, and
 * `verifyTally: null` leaves bitvid tallies out.
 *
 * @returns {Promise<Array<{requestId: string, signedAt: number, keys: string[], sats: number, paymentHash: string}>>}
 */
export async function readZaps(events, { tools, verifyTally, wants = () => true } = {}) {
  const zaps = [];
  let checks = 0;
  let turnStarted = performance.now();
  for (const event of Array.isArray(events) ? events : []) {
    if (checks >= CHECKS_IN_A_ROW || performance.now() - turnStarted >= TURN_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      checks = 0;
      turnStarted = performance.now();
    }
    const claim = readClaim(event, { tools, verifyTally });
    if (!claim || !wants(claim.zap.keys)) {
      continue;
    }
    if (!answersFor(tools).has(claim.text)) {
      checks += 1;
    }
    if (isSigned(claim, tools)) {
      zaps.push(claim.zap);
    }
  }
  return zaps;
}

/**
 * Adds one zap to those counted so far. One request is one zap, however many
 * receipts carry it; if their invoices differ, the smallest is kept.
 * @param {Map<string, {sats: number, paymentHash: string}>} counted by request id
 */
export function countZap(counted, zap) {
  const before = counted.get(zap.requestId);
  if (!before || zap.sats < before.sats) {
    counted.set(zap.requestId, zap);
  }
}

/** The counted zaps, with each invoice once however many requests name it. */
export function distinctPayments(counted) {
  const byPayment = new Map();
  for (const zap of counted.values()) {
    const before = byPayment.get(zap.paymentHash);
    if (!before || zap.sats > before.sats) {
      byPayment.set(zap.paymentHash, zap);
    }
  }
  return [...byPayment.values()];
}
