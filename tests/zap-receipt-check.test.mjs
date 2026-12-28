// Which zap receipts count toward a video's or channel's sats, the "Most
// Zapped" order and the popularity chart (NIP-57, docs/zap-tally-plan.md §7).
//
// test_integrity_note:
//   change_type: ["new_tests"]
//   scenarios:
//     - id: SCN-zap-receipt-signed-request
//       given: "receipts whose request is missing, unsigned, altered or of another kind"
//       when: "the zap totals batch flushes"
//       then: "nothing is counted"
//     - id: SCN-zap-receipt-target-from-request
//       given: "a receipt that names another video than its signed request"
//       when: "both videos' totals are requested"
//       then: "the sats go to the video the payer named"
//     - id: SCN-zap-receipt-invoice-only
//       given: "no readable invoice, or one that disagrees with the stated amount"
//       when: "the batch flushes"
//       then: "the zap counts as nothing"
//     - id: SCN-zap-receipt-once
//       given: "one request in many receipts, or one invoice under many requests"
//       when: "the batch flushes"
//       then: "it counts once, by the smallest invoice"
//     - id: SCN-zap-tally-signed-request
//       given: "a paid tally whose request is signed or not"
//       when: "the batch flushes"
//       then: "only the signed one counts, once beside its receipt"
//     - id: SCN-sent-zaps-kept
//       given: "the visitor's own record of a sent zap"
//       when: "a receipt that doesn't count arrives for the same video"
//       then: "the record stays; a receipt that counts replaces it"
//     - id: SCN-zap-chart-signed-date
//       given: "receipts dated differently from their signed requests"
//       when: "the chart buckets them"
//       then: "each zap is on the day its payer signed, inside the chart's window"
//   observable_outcomes:
//     - "getSnapshot totals; localStorage ledger; chart buckets"
//   determinism_controls:
//     - "scripted relay answers, manual flush, fixed dates; real event hash and invoice reader; stand-in signature check"
//   anti_cheat_rationale:
//     prevents: ["hard-coded return value", "over-mocking internal logic"]
//   relaxation:
//     did_relax_any_assertion: false

import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import { strict as assert } from "node:assert";
import { verifyEvent } from "nostr-tools";
import { createZapTotalsStore } from "../js/zapTotals.js";
import { buildZapSatsTimeSeries } from "../js/viewCountChart.js";
import { readZaps } from "../js/payments/zapReader.js";
import { RECIPIENT, invoice, paidTally, zapReceipt, zapRequest, zapTools } from "./test-helpers/zap-receipt-fixture.mjs";

const VIDEO = `30078:${RECIPIENT}:video-1`;
const OTHER = `30078:${RECIPIENT}:video-2`;
const DAY = 86400;

function makeStore(events, { tools = zapTools, persistKey = null, now = () => 10 * 60 * 1000 } = {}) {
  return createZapTotalsStore({
    persistKey,
    now,
    getTools: () => tools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({ list: async () => events }),
    }),
    schedule: () => 1,
  });
}

async function totals(events, options) {
  const store = makeStore(events, options);
  store.request(["a", VIDEO]);
  store.request(["a", OTHER]);
  store.request(["p", RECIPIENT]);
  await store.flush();
  return {
    video: store.getSnapshot(["a", VIDEO]),
    other: store.getSnapshot(["a", OTHER]),
    channel: store.getSnapshot(["p", RECIPIENT]),
  };
}

const NOTHING = { video: 0, other: 0, channel: 0 };

test("an ordinary zap counts for its video and its channel", async () => {
  assert.deepEqual(await totals([zapReceipt("one", [["a", VIDEO]], 21)]), { video: 21, other: 0, channel: 21 });
  // The stated amount is optional in NIP-57; the invoice is what counts.
  const request = zapRequest([["a", VIDEO]]);
  assert.deepEqual(await totals([zapReceipt("two", [["a", VIDEO]], 34, { request })]), { video: 34, other: 0, channel: 34 });
});

test("a receipt with only a stated amount counts as nothing", async () => {
  const made = {
    id: "1".repeat(64),
    kind: 9735,
    created_at: 1700000000,
    tags: [["a", VIDEO], ["description", JSON.stringify({ tags: [["amount", "5000000000"]] })]],
  };
  assert.deepEqual(await totals([made]), NOTHING);
  // Signed, but with no invoice or one that can't be read.
  assert.deepEqual(await totals([zapReceipt("none", [["a", VIDEO]], 21, { bolt11: "" })]), NOTHING);
  assert.deepEqual(await totals([zapReceipt("odd", [["a", VIDEO]], 21, { bolt11: "garbage" })]), NOTHING);
});

test("a request that isn't a signed zap request counts as nothing", async () => {
  const good = zapRequest([["a", VIDEO]], { sats: 21 });
  const cases = {
    "no request": "",
    "not JSON": "not json",
    "null": "null",
    "bad signature": { ...good, sig: "b".repeat(128) },
    "no signature": { ...good, sig: undefined },
    "altered after signing": { ...good, pubkey: "e".repeat(64) },
    "another kind": zapRequest([["a", VIDEO]], { sats: 21, kind: 1 }),
    "two recipients": zapRequest([["p", RECIPIENT], ["p", "e".repeat(64)], ["a", VIDEO]], { sats: 21 }),
    "two videos": zapRequest([["a", VIDEO], ["a", OTHER]], { sats: 21 }),
  };
  for (const [name, request] of Object.entries(cases)) {
    assert.deepEqual(await totals([zapReceipt(name, [["a", VIDEO], ["p", RECIPIENT]], 21, { request })]), NOTHING, name);
  }
});

test("nostr-tools' own check refuses the stand-in signature", async () => {
  const tools = { ...zapTools, verifyEvent };
  assert.deepEqual(await totals([zapReceipt("one", [["a", VIDEO]], 21)], { tools }), NOTHING);
});

test("without a signature check, receipts wait and count as nothing", async () => {
  const tools = { nip57: zapTools.nip57 };
  assert.deepEqual(await totals([zapReceipt("one", [["a", VIDEO]], 21)], { tools }), NOTHING);
});

test("the sats go to the video the payer named, not the one on the receipt", async () => {
  const request = zapRequest([["a", VIDEO]], { sats: 21 });
  const receipt = zapReceipt("moved", [["a", VIDEO]], 21, { request, pointers: [["a", OTHER], ["p", RECIPIENT]] });
  assert.deepEqual(await totals([receipt]), { video: 21, other: 0, channel: 21 });
});

test("the invoice must be for the amount the payer stated", async () => {
  const request = zapRequest([["a", VIDEO]], { sats: 21 });
  const bolt11 = invoice(2100000, "big");
  assert.deepEqual(await totals([zapReceipt("big", [["a", VIDEO]], 21, { request, bolt11 })]), NOTHING);
});

test("one request counts once, by its smallest invoice, however many receipts carry it", async () => {
  const request = zapRequest([["a", VIDEO]]);
  const carried = [500, 21, 90].map((sats, i) => zapReceipt(`copy ${i}`, [["a", VIDEO]], sats, { request }));
  assert.equal((await totals(carried)).video, 21);
  assert.equal((await totals([...carried].reverse())).video, 21);
});

test("one invoice counts once, however many requests name it", async () => {
  const bolt11 = invoice(21, "shared");
  const many = ["x", "y", "z"].map((name) => zapReceipt(name, [["a", VIDEO]], 21, { bolt11 }));
  assert.equal((await totals(many)).video, 21);
});

test("a bitvid tally needs a signed request too, and counts once beside its receipt", async () => {
  const request = zapRequest([["a", VIDEO]], { sats: 21 });
  const tally = paidTally("paid", 21, request);
  assert.deepEqual(await totals([tally]), { video: 21, other: 0, channel: 21 });
  assert.deepEqual(await totals([paidTally("paid", 21, { ...request, sig: "b".repeat(128) })]), NOTHING);
  assert.deepEqual(await totals([paidTally("paid", 5000000, { tags: [["a", VIDEO]] })]), NOTHING);
  const bolt11 = tally.tags.find(([name]) => name === "bolt11")[1];
  const receipt = zapReceipt("same payment", [["a", VIDEO]], 21, { request, bolt11 });
  assert.equal((await totals([receipt, tally])).video, 21);
});

test("asking again counts nothing twice", async () => {
  let time = 10 * 60 * 1000;
  const store = makeStore([zapReceipt("one", [["a", VIDEO]], 21)], { now: () => time });
  for (let i = 0; i < 3; i += 1) {
    store.request(["a", VIDEO]);
    await store.flush();
    time += 10 * 60 * 1000;
  }
  assert.equal(store.getSnapshot(["a", VIDEO]), 21);
});

test("many receipts let the page run between checks, and all count", async () => {
  const events = Array.from({ length: 40 }, (_, i) => zapReceipt(`zap ${i}`, [["a", VIDEO]], 10));
  let checked = 0;
  let longest = 0;
  let inARow = 0;
  const tools = {
    ...zapTools,
    verifyEvent: (event) => {
      checked += 1;
      inARow += 1;
      longest = Math.max(longest, inARow);
      return zapTools.verifyEvent(event);
    },
  };
  const store = makeStore(events, { tools });
  store.request(["a", VIDEO]);
  // Stands for the page: runs whenever it gets a turn.
  let open = true;
  const turn = () => {
    inARow = 0;
    if (open) setImmediate(turn);
  };
  setImmediate(turn);
  await store.flush();
  open = false;
  assert.equal(store.getSnapshot(["a", VIDEO]), 400);
  assert.equal(checked, 40, "each request is checked once");
  assert.ok(longest <= 8, `at most a few checks in a row, saw ${longest}`);
});

test("only a receipt that counts replaces the visitor's own record of a sent zap", async () => {
  const KEY = "bitvid:sentZaps:check";
  localStorage.removeItem(KEY);
  createZapTotalsStore({ persistKey: KEY }).ingestLocalZap(["a", VIDEO], 2100);

  const unsigned = zapReceipt("unsigned", [["a", VIDEO]], 1, { request: { ...zapRequest([["a", VIDEO]]), sig: "b".repeat(128) } });
  const noInvoice = zapReceipt("no invoice", [["a", VIDEO]], 1, { bolt11: "" });
  const elsewhere = zapReceipt("elsewhere", [["a", OTHER]], 1, { pointers: [["a", VIDEO]] });
  const kept = makeStore([unsigned, noInvoice, elsewhere], { persistKey: KEY });
  kept.request(["a", VIDEO]);
  await kept.flush();
  assert.equal(kept.getSnapshot(["a", VIDEO]), 2100, "the record stays");
  assert.deepEqual(JSON.parse(localStorage.getItem(KEY)), { [`a:${VIDEO}`]: 2100 }, "and is still saved");

  const replaced = makeStore([zapReceipt("real", [["a", VIDEO]], 2100)], { persistKey: KEY });
  replaced.request(["a", VIDEO]);
  await replaced.flush();
  assert.equal(replaced.getSnapshot(["a", VIDEO]), 2100, "the receipt replaces it, not adds to it");
  assert.equal(localStorage.getItem(KEY), null);
});

test("chart: a zap is on the day its payer signed, and only for this video", async () => {
  const at = (name, signed, received, pointers = [["a", VIDEO]]) =>
    zapReceipt(name, pointers, 21, { request: zapRequest(pointers, { sats: 21, createdAt: signed, comment: name }), createdAt: received });
  const events = [
    at("ordinary", 10 * DAY + 5, 10 * DAY + 9),
    at("late receipt", 11 * DAY + 5, 14 * DAY),
    at("other video", 10 * DAY + 5, 10 * DAY + 9, [["a", OTHER]]),
    at("before the window", 2 * DAY, 11 * DAY),
    at("ahead of now", 30 * DAY, 11 * DAY),
    zapReceipt("unsigned", [["a", VIDEO]], 21, { request: { ...zapRequest([["a", VIDEO]], { sats: 21, createdAt: 10 * DAY }), sig: "" } }),
  ];
  const { series, total } = buildZapSatsTimeSeries(await readZaps(events, { tools: zapTools }), { pointer: ["a", VIDEO], since: 5 * DAY, until: 15 * DAY });
  assert.equal(total, 42);
  assert.deepEqual(series.map(({ bucketStart, sats }) => [bucketStart / DAY, sats]), [[10, 21], [11, 21]]);
});
