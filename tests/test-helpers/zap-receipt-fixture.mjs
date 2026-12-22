// Zap receipts for tests, shaped as NIP-57 says: a signed request inside a
// receipt, with an invoice. The request's id is its real hash and the invoice
// is read by the real nostr-tools reader. Only the signature is a stand-in, so
// no key is needed: `zapTools.verifyEvent` accepts GOOD_SIG on a request whose
// id is its own hash, and nothing else.
import { getEventHash, nip57 } from "nostr-tools";
import { bech32, bytesToHex, sha256 } from "../../vendor/crypto-helpers.bundle.min.js";

export const GOOD_SIG = "a".repeat(128);
export const RECIPIENT = "c".repeat(64);
export const PAYER = "d".repeat(64);

export const zapTools = {
  nip57: { getSatoshisAmountFromBolt11: nip57.getSatoshisAmountFromBolt11 },
  verifyEvent: (event) =>
    event.sig === GOOD_SIG && event.id === getEventHash(event),
};

const preimageOf = (payment) => sha256(new TextEncoder().encode(`payment ${payment}`));

/** An invoice for whole sats. `payment` tells one payment from another. */
export function invoice(sats, payment) {
  const hash = sha256(preimageOf(payment));
  const words = bech32.toWords(hash);
  const body = [...new Array(7).fill(0), 1, words.length >> 5, words.length & 31, ...words, ...new Array(104).fill(0)];
  return bech32.encode(`lnbc${sats * 10}n`, body, 2000);
}

/** A zap request signed by the payer for these pointer tags. */
export function zapRequest(pointers, { sats, createdAt = 1700000000, payer = PAYER, kind = 9734, comment = "", sig = GOOD_SIG } = {}) {
  const event = {
    kind,
    pubkey: payer,
    created_at: createdAt,
    content: comment,
    tags: [
      ...(pointers.some(([name]) => name === "p") ? [] : [["p", RECIPIENT]]),
      ...pointers,
      ...(sats === undefined ? [] : [["amount", String(sats * 1000)]]),
    ],
  };
  return { ...event, id: getEventHash(event), sig };
}

/**
 * A receipt. By default it is honest: it repeats the request's pointers and
 * carries an invoice for the request's amount. Pass `request`, `pointers`,
 * `bolt11` or `createdAt` to make it say something else.
 */
export function zapReceipt(name, pointers, sats, options = {}) {
  // The name goes into the comment, so two zaps are two requests.
  const request = options.request ?? zapRequest(pointers, { sats, comment: name });
  const bolt11 = options.bolt11 ?? invoice(sats, name);
  return {
    id: bytesToHex(sha256(new TextEncoder().encode(`receipt ${name}`))),
    kind: 9735,
    pubkey: "f".repeat(64),
    created_at: options.createdAt ?? request.created_at + 5,
    content: "",
    tags: [
      ...(options.pointers ?? request?.tags?.filter(([tag]) => ["p", "e", "a"].includes(tag)) ?? pointers),
      ...(bolt11 ? [["bolt11", bolt11]] : []),
      ["description", typeof request === "string" ? request : JSON.stringify(request)],
    ],
  };
}

/** A bitvid tally (kind 30081) for a paid invoice, carrying this request. */
export function paidTally(payment, sats, request) {
  const preimage = preimageOf(payment);
  return {
    id: bytesToHex(sha256(new TextEncoder().encode(`tally ${payment}`))),
    kind: 30081,
    pubkey: PAYER,
    created_at: 1700000010,
    content: "",
    tags: [
      ["d", bytesToHex(sha256(preimage))],
      ["bolt11", invoice(sats, payment)],
      ["preimage", bytesToHex(preimage)],
      ["description", JSON.stringify(request)],
    ],
  };
}
