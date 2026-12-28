// #47 "Most Zapped": per-video zap totals aggregated from kind-9735 receipts.
// Covers the amount (read from the invoice, never from the stated amount),
// the batched store (request → scheduled fetch → totals; receipt dedupe;
// zero-receipt answers cached; change signal), and the feed sorter that ranks
// by the injected zap total.
//
// test_integrity_note:
//   change_type: ["spec_correction"]
//   scenarios:
//     - id: SCN-zap-total-aggregation
//       given: "a fake relay pool returning scripted 9735 receipts for requested #a/#e pointers"
//       when: "pointers are requested and the batch flushes"
//       then: "totals sum per pointer, duplicate receipt ids never double-count, empty answers cache as 0, listeners fire"
//     - id: SCN-most-zapped-sorter
//       given: "feed items with differing zap totals / authors / mute states"
//       when: "createMostZappedSorter runs"
//       then: "sats desc, recency tie-break, trusted-muted sink last"
//   observable_outcomes:
//     - "getSnapshot/request return the summed sats"
//     - "sorted order of feed items"
//   determinism_controls:
//     - "injected now/schedule; manual flush(); no timers or sockets"
//   anti_cheat_rationale:
//     prevents: ["hard-coded return value", "over-mocking internal logic"]
//   relaxation:
//     did_relax_any_assertion: false
//     if_true_explain_spec_basis: "The fixtures are now complete NIP-57 receipts (a signed request and an invoice); every total asserted is unchanged. The amount is the invoice's, so without a readable invoice it is asserted as 0. See docs/spec_changes/2026-12-22-zap-request-check.md."

import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import { strict as assert } from "node:assert";
import {
  createZapTotalsStore,
  pointerKey,
  profilePointer,
} from "../js/zapTotals.js";
import { readInvoiceSats, readZaps } from "../js/payments/zapReader.js";
import { invoice, zapReceipt, zapRequest, zapTools } from "./test-helpers/zap-receipt-fixture.mjs";
import { createMostZappedSorter } from "../js/feedEngine/sorters.js";

const CREATOR_HEX = "c".repeat(64);

const A1 = "30078:aaaa:video-1";
const A2 = "30078:bbbb:video-2";

test("amount: the invoice's, never the stated one; garbage → 0", async () => {
  assert.equal(readInvoiceSats(invoice(21, "one"), zapTools), 21);
  assert.equal(readInvoiceSats("garbage", zapTools), 0);
  assert.equal(readInvoiceSats("", zapTools), 0);
  assert.equal(readInvoiceSats(invoice(21, "one"), null), 0);
  // A signed request states 50 sats, but the invoice can't be read.
  const receipt = zapReceipt("stated", [["a", A1]], 50, { bolt11: "garbage" });
  assert.deepEqual(await readZaps([receipt], { tools: zapTools }), []);
});

test("pointerKey accepts BOTH app shapes and rejects unusable pointers", () => {
  // Tag-style ARRAY — what deriveVideoPointerInfo/resolveVideoPointer actually
  // produce (regression: the object-only version silently zeroed every card
  // badge and the Most Zapped ranking).
  assert.equal(pointerKey(["a", A1]), `a:${A1}`);
  assert.equal(pointerKey(["e", "evt1", "wss://relay.example"]), "e:evt1");
  assert.equal(pointerKey(["x", "nope"]), "");
  // Object form.
  assert.equal(pointerKey({ type: "a", value: A1 }), `a:${A1}`);
  assert.equal(pointerKey({ type: "e", value: "evt1" }), "e:evt1");
  assert.equal(pointerKey({ type: "x", value: "nope" }), "");
  assert.equal(pointerKey(null), "");
});

function makeStore({ receipts = [], now = () => 1000 } = {}) {
  const listCalls = [];
  const scheduled = [];
  const store = createZapTotalsStore({
    now,
    persistKey: null, // in-memory; the durable ledger has its own test
    getTools: () => zapTools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({
        list: async ({ relays, filters }) => {
          listCalls.push({ relays, filters });
          return receipts;
        },
      }),
    }),
    schedule: (fn) => {
      scheduled.push(fn);
      return 1;
    },
  });
  return { store, listCalls, scheduled };
}

test("batched fetch sums receipts per pointer and dedupes by receipt id", async () => {
  const { store, listCalls } = makeStore({
    receipts: [
      zapReceipt("r1", [["a", A1]], 21),
      zapReceipt("r2", [["a", A1]], 100),
      zapReceipt("r3", [["a", A2]], 5),
      zapReceipt("r3", [["a", A2]], 5), // the same receipt again — ignored
    ],
  });

  assert.equal(store.request({ type: "a", value: A1 }), 0, "cold cache reads 0");
  store.request({ type: "a", value: A2 });
  await store.flush();

  assert.equal(store.getSnapshot({ type: "a", value: A1 }), 121);
  assert.equal(store.getSnapshot({ type: "a", value: A2 }), 5);
  assert.equal(listCalls.length, 1, "one batched fetch for both pointers");
  assert.equal(
    listCalls[0].filters[0]["#a"].length,
    2,
    "both pointers in one #a filter",
  );
});

test("zero-receipt answers are cached (no immediate refetch) and listeners fire", async () => {
  let t = 1000;
  const { store, listCalls, scheduled } = makeStore({ receipts: [], now: () => t });
  let changes = 0;
  store.onChange(() => {
    changes += 1;
  });

  store.request({ type: "e", value: "evt1" });
  await store.flush();
  assert.equal(changes, 1, "an answered batch notifies even when empty");
  assert.equal(store.getSnapshot({ type: "e", value: "evt1" }), 0);

  const schedulesBefore = scheduled.length;
  store.request({ type: "e", value: "evt1" });
  assert.equal(scheduled.length, schedulesBefore, "fresh zero answer is not refetched");
  assert.equal(listCalls.length, 1);

  // After the TTL, the same pointer refetches.
  t += 10 * 60 * 1000;
  store.request({ type: "e", value: "evt1" });
  assert.equal(scheduled.length, schedulesBefore + 1, "stale entry schedules again");
});

test("optimistic ingest bumps instantly, then a real receipt replaces it (no double-count)", async () => {
  let t = 1000;
  let scripted = [];
  const s = createZapTotalsStore({
    now: () => t,
    persistKey: null,
    getTools: () => zapTools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({ list: async () => scripted }),
    }),
    schedule: (fn) => { fn(); return 1; },
  });
  let changes = 0;
  s.onChange(() => { changes += 1; });

  const pointer = { type: "a", value: A1 };
  // Optimistic bump shows immediately, no fetch needed.
  s.ingestLocalZap(pointer, 2100);
  assert.equal(s.getSnapshot(pointer), 2100, "optimistic sats visible instantly");
  assert.ok(changes >= 1, "change emitted for the badge");

  // Later, past the fetch TTL, the real receipt for the same zap lands →
  // replaces the optimistic portion (total stays 2100, not 4200).
  t += 5 * 60 * 1000;
  scripted = [zapReceipt("real-1", [["a", A1]], 2100)];
  s.request(pointer); // stale now → schedules; schedule() runs it inline
  await s.flush();
  assert.equal(
    s.getSnapshot(pointer),
    2100,
    "real receipt replaced the optimistic bump — not added to it",
  );
});

test("durable ledger: sent zaps persist across reload; a real receipt prunes them", async () => {
  const KEY = "bitvid:sentZaps:test";
  localStorage.removeItem(KEY);
  const pointer = { type: "a", value: A1 };

  // Session 1: send a zap. No receipt is ever published (Strike-style).
  const s1 = createZapTotalsStore({ persistKey: KEY });
  s1.ingestLocalZap(pointer, 2100);
  assert.equal(s1.getSnapshot(pointer), 2100);

  // Session 2 (reload): a fresh store seeds from the durable ledger — the zap
  // still shows, so the badge + Most-Zapped rank survive with no relay receipt.
  const s2 = createZapTotalsStore({ persistKey: KEY });
  assert.equal(s2.getSnapshot(pointer), 2100, "sent zap persisted across reload");

  // Session 3: now a real receipt for this video DOES appear on relays → the
  // relay becomes authoritative and the ledger entry is pruned (no double-count).
  let scripted = [zapReceipt("r-1", [["a", A1]], 2100)];
  const s3 = createZapTotalsStore({
    persistKey: KEY,
    now: () => 10 * 60 * 1000, // past the fetch TTL so the seeded entry is stale
    getTools: () => zapTools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({ list: async () => scripted }),
    }),
    schedule: (fn) => { fn(); return 1; },
  });
  s3.request(pointer);
  await s3.flush();
  assert.equal(s3.getSnapshot(pointer), 2100, "relay receipt now the source (not 4200)");

  // Session 4 (reload after prune): ledger cleared, so only relay data remains.
  const s4 = createZapTotalsStore({ persistKey: KEY });
  assert.equal(s4.getSnapshot(pointer), 0, "ledger pruned once the relay had a receipt");
  localStorage.removeItem(KEY);
});

// bitvid tally counting (docs/zap-tally-plan.md §4): tallies are verified,
// deduped against 9735s by payment_hash, and gated by isTallyEnabled.
const tallyEvent = (id, { pointerA, paymentHash, valid = true }) => ({
  id,
  kind: 30081,
  tags: [
    ["d", paymentHash],
    ["a", pointerA],
    ["bolt11", `lnbc-${paymentHash}`],
    ["preimage", `pre-${paymentHash}`],
    ["description", JSON.stringify(zapRequest([["a", pointerA]], { sats: 500, comment: id }))],
  ],
  __valid: valid,
});

function makeTallyStore({ receipts = [], enabled = true } = {}) {
  // Inject a verifier that trusts our fixtures' __valid flag and reports a
  // fixed sats amount + the event's own a/e pointer tags + payment_hash (d tag).
  const verifyTally = (event) => {
    if (!event?.__valid) return { ok: false };
    const d = event.tags.find((t) => t[0] === "d")?.[1];
    const pointerTags = event.tags.filter((t) => t[0] === "a" || t[0] === "e" || t[0] === "p");
    return { ok: true, sats: 500, paymentHash: d, pointerTags };
  };
  return createZapTotalsStore({
    persistKey: null,
    isTallyEnabled: () => enabled,
    verifyTally,
    tallyKind: 30081,
    getTools: () => zapTools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({ list: async () => receipts }),
    }),
    schedule: (fn) => { fn(); return 1; },
  });
}

test("tally counting: a verified tally adds sats; an invalid one is ignored", async () => {
  const store = makeTallyStore({
    receipts: [
      tallyEvent("t1", { pointerA: A1, paymentHash: "ph-1", valid: true }),
      tallyEvent("t2", { pointerA: A1, paymentHash: "ph-2", valid: false }),
    ],
  });
  store.request({ type: "a", value: A1 });
  await store.flush();
  assert.equal(store.getSnapshot({ type: "a", value: A1 }), 500, "only the valid tally counts");
});

test("cross-source dedup: a 9735 and a tally with the same payment_hash count once", async () => {
  // Tally against tally here; a receipt against a tally, with a real invoice,
  // is in tests/zap-receipt-check.test.mjs.
  const shared = "dupHASH";
  const store = makeTallyStore({
    receipts: [
      tallyEvent("t1", { pointerA: A1, paymentHash: shared, valid: true }),
      tallyEvent("t2", { pointerA: A1, paymentHash: shared, valid: true }), // same payment
    ],
  });
  store.request({ type: "a", value: A1 });
  await store.flush();
  assert.equal(
    store.getSnapshot({ type: "a", value: A1 }),
    500,
    "same payment_hash counted once, not 1000",
  );
});

test("profilePointer + pointerKey accept p: (channel total)", () => {
  assert.deepEqual(profilePointer(CREATOR_HEX), ["p", CREATOR_HEX]);
  assert.equal(profilePointer("  " + CREATOR_HEX.toUpperCase() + "  ")[1], CREATOR_HEX);
  assert.equal(profilePointer(""), null);
  assert.equal(pointerKey(["p", CREATOR_HEX]), `p:${CREATOR_HEX}`);
  assert.equal(pointerKey({ type: "p", value: CREATOR_HEX }), `p:${CREATOR_HEX}`);
});

test("profile counting: a p: pointer counts #p-tagged zaps (direct + via video)", async () => {
  // A video zap's 9735 carries both #a (video) and #p (creator). Querying the
  // creator's p: pointer should count it toward the channel total.
  const store = createZapTotalsStore({
    persistKey: null,
    isTallyEnabled: () => false, // 9735-only for this test
    getTools: () => zapTools,
    getClient: () => ({
      relays: ["wss://relay.example"],
      getSubscriptionManager: () => ({
        list: async () => [
          zapReceipt("r1", [["p", CREATOR_HEX], ["a", A1]], 1500),
          zapReceipt("r2", [["p", CREATOR_HEX]], 600), // direct
        ],
      }),
    }),
    schedule: (fn) => { fn(); return 1; },
  });
  store.request({ type: "p", value: CREATOR_HEX });
  await store.flush();
  assert.equal(
    store.getSnapshot({ type: "p", value: CREATOR_HEX }),
    2100,
    "channel total sums every #p-tagged zap",
  );
});

test("tally counting is gated: disabled → tallies ignored", async () => {
  const store = makeTallyStore({
    enabled: false,
    receipts: [tallyEvent("t1", { pointerA: A1, paymentHash: "ph-1", valid: true })],
  });
  store.request({ type: "a", value: A1 });
  await store.flush();
  assert.equal(store.getSnapshot({ type: "a", value: A1 }), 0, "flag off → not counted");
});

test("most-zapped sorter: sats desc, recency tie-break, muted sinks", () => {
  const item = (id, author, sats, createdAt, muted = false) => ({
    video: { id, pubkey: author, created_at: createdAt },
    metadata: muted ? { moderation: { trustedMuted: true } } : {},
    sats,
  });
  const items = [
    item("low", "a1", 5, 300),
    item("high", "a2", 500, 100),
    item("tie-new", "a3", 50, 200),
    item("tie-old", "a4", 50, 100),
    item("muted-whale", "a5", 9999, 400, true),
  ];
  const sorter = createMostZappedSorter();
  const sorted = sorter(items, { runtime: { getZapTotal: (video) => items.find((i) => i.video === video)?.sats || 0 } });
  assert.deepEqual(
    sorted.map((entry) => entry.video.id),
    ["high", "tie-new", "tie-old", "low", "muted-whale"],
    "sats desc, newer wins ties, trusted-muted last regardless of sats",
  );
});

test("most-zapped sorter keeps strict zap order when one creator has several top videos", () => {
  const item = (id, author, sats, createdAt) => ({
    video: { id, pubkey: author, created_at: createdAt },
    metadata: {},
    sats,
  });
  const items = [
    item("creator-a-top", "creator-a", 900, 100),
    item("creator-a-second", "creator-a", 800, 200),
    item("creator-b", "creator-b", 700, 300),
  ];
  const sorted = createMostZappedSorter()(items, {
    runtime: { getZapTotal: (video) => items.find((entry) => entry.video === video)?.sats || 0 },
  });

  assert.deepEqual(
    sorted.map((entry) => entry.video.id),
    ["creator-a-top", "creator-a-second", "creator-b"],
    "a diversity rule must not move a lower-zapped video above a higher-zapped one",
  );
});
