import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// bitvid never receives a tip, or part of one, that the tipper was not told
// about first, and never while the creator's part is unpaid.

const CREATOR = "creator@example.com";
const PLATFORM = "platform@example.com";
const PUBKEY = "c".repeat(64);

globalThis.window ??= {};
globalThis.fetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () => ({
    tag: "payRequest",
    callback: `${url}/callback`,
    minSendable: 1000,
    maxSendable: 100_000_000,
    metadata: "[]",
  }),
  text: async () => "",
});

const { splitAndZap } = await import("../js/payments/zapSplit.js");
const { describeZapSplit, TIP_TERMS_URL } = await import(
  "../js/payments/zapSplitRules.js"
);
const { calculateZapShares, setCachedPlatformLightningAddress } = await import(
  "../js/payments/zapSharedState.js"
);
const { getDefaultPlatformFeePercent } = await import(
  "../js/payments/platformFee.js"
);
const { default: ZapController } = await import("../js/ui/zapController.js");

const FEE = getDefaultPlatformFeePercent();
const { creatorShare: CREATOR_SATS, platformShare: PLATFORM_SATS } =
  calculateZapShares(1000);

function walletThat(fails) {
  const paid = [];
  let current = "";
  const deps = {
    lnurl: {
      resolveLightningAddress(address) {
        current = address;
        return { type: "lud16", address, url: `https://example.com/${address}` };
      },
      encodeLnurlBech32: () => "lnurl1test",
      fetchPayServiceData: async () => ({ allowsNostr: false }),
      validateInvoiceAmount: (_metadata, sats) => ({ amountMsats: sats * 1000 }),
      requestInvoice: async () => ({ invoice: "lnbc-test" }),
    },
    wallet: {
      ensureWallet: async () => ({}),
      sendPayment: async (_invoice, { amountSats }) => {
        if (fails(current)) {
          throw new Error(`No route to ${current}`);
        }
        paid.push({ to: current, sats: amountSats });
        return { result: { preimage: "ab".repeat(32) } };
      },
    },
    platformAddress: { getPlatformLightningAddress: async () => PLATFORM },
    validator: { validateZapReceipt: async () => ({ status: "skipped" }) },
  };
  return { deps, paid };
}

function tip(deps, lightningAddress, amountSats = 1000) {
  return splitAndZap(
    { videoEvent: { id: "v", pubkey: PUBKEY, tags: [], lightningAddress }, amountSats },
    deps
  );
}

// The creator can't be paid: bitvid gets nothing, and its part is kept for a retry.
{
  const { deps, paid } = walletThat((address) => address === CREATOR);
  const { receipts } = await tip(deps, CREATOR);
  assert.deepEqual(paid, [], "nothing leaves the wallet");
  assert.deepEqual(
    receipts.map((r) => [r.recipientType, r.status, r.amount]),
    [
      ["creator", "error", CREATOR_SATS],
      ["platform", "error", PLATFORM_SATS],
    ]
  );
  assert.match(receipts[1].error.message, /creator's payment did not go through/);
}

// The creator has no address: refused, not sent to bitvid instead.
for (const missing of ["", "   ", null, undefined]) {
  const { deps, paid } = walletThat(() => false);
  await assert.rejects(tip(deps, missing), /has not configured a Lightning address/);
  assert.deepEqual(paid, []);
}

// What the tipper reads before sending.
{
  const shares = calculateZapShares(1000);
  const addresses = { creatorAddress: CREATOR, platformAddress: PLATFORM };
  assert.equal(
    describeZapSplit({ shares, ...addresses }),
    `Creator gets ${CREATOR_SATS} sats • bitvid gets ${PLATFORM_SATS} sats`
  );
  assert.match(describeZapSplit(), new RegExp(`bitvid gets ${FEE}% of a tip`));
  assert.match(
    describeZapSplit({ shares, creatorAddress: " Platform@Example.com ", platformAddress: PLATFORM }),
    /^All 1000 sats go to bitvid\./
  );
}

// The published terms state the share the code takes, and the link reaches them.
{
  const page = await readFile(
    new URL("../content/docs/community/how-tips-work.md", import.meta.url),
    "utf8"
  );
  assert.ok(page.includes(`| bitvid | ${FEE}% |`), "terms show bitvid's share");
  assert.ok(page.includes(`| The creator | ${100 - FEE}% |`), "terms show the creator's share");
  const shares = calculateZapShares(1000);
  assert.ok(
    page.includes(
      `the creator gets ${shares.creatorShare} sats and bitvid gets ${shares.platformShare} sats`
    ),
    "the worked example matches the code"
  );
  const toc = await readFile(new URL("../content/docs/toc.json", import.meta.url), "utf8");
  const slug = new URLSearchParams(TIP_TERMS_URL.slice(1)).get("doc");
  assert.ok(toc.includes(`"slug": "${slug}"`), "the terms are in the docs menu");
}

// Retry in the tip window.
function createController(outcomes) {
  const attempts = [];
  const statuses = [];
  const videoModal = new Proxy(
    { setZapStatus: (message, tone) => statuses.push({ message, tone }) },
    { get: (target, name) => target[name] ?? (() => {}) }
  );
  const controller = new ZapController({
    videoModal,
    getCurrentVideo: () => ({ id: "v", pubkey: PUBKEY, tags: [], lightningAddress: CREATOR }),
    getActiveNwcSettings: () => ({ nwcUri: "nostr+walletconnect://example" }),
    isUserLoggedIn: () => true,
    payments: { readCreatorAddress: async () => CREATOR },
    splitAndZap: async ({ amountSats }) => {
      attempts.push(amountSats);
      const outcome = outcomes.shift();
      if (outcome instanceof Error) {
        throw outcome;
      }
      return { receipts: outcome };
    },
  });
  return { controller, attempts, statuses };
}

const receipt = (recipientType, amount, status) => ({
  recipientType,
  amount,
  status,
  ...(status === "error" ? { error: new Error("No route") } : {}),
});
const pending = (controller) =>
  (controller.modalZapRetryState?.shares || []).map((s) => [s.type, s.amount]);

setCachedPlatformLightningAddress(PLATFORM);

// The creator fails again: bitvid's part is not tried, and both parts stay unpaid.
{
  const { controller, attempts, statuses } = createController([
    [receipt("creator", 700, "error"), receipt("platform", 300, "error")],
    [receipt("creator", 700, "error")],
    [receipt("creator", 700, "success")],
    [receipt("platform", 300, "success")],
  ]);
  await controller.sendZap({ amount: 1000 });
  assert.deepEqual(pending(controller), [["creator", 700], ["platform", 300]]);

  await controller.sendZap({ amount: 1000 });
  assert.deepEqual(attempts, [1000, 700], "bitvid's part was not attempted");
  assert.deepEqual(pending(controller), [["creator", 700], ["platform", 300]]);
  assert.equal(statuses.at(-1).tone, "warning", "a failed retry is not reported as sent");

  await controller.sendZap({ amount: 1000 });
  assert.deepEqual(attempts, [1000, 700, 700, 300]);
  assert.deepEqual(pending(controller), []);
}

// The creator was paid but bitvid's part fails: only that part is retried, also
// when the retry throws, so the creator is never paid twice.
{
  const { controller, attempts } = createController([
    [receipt("creator", 700, "success"), receipt("platform", 300, "error")],
    new Error("wallet offline"),
    [receipt("platform", 300, "success")],
  ]);
  await controller.sendZap({ amount: 1000 });
  await controller.sendZap({ amount: 1000 });
  assert.deepEqual(pending(controller), [["platform", 300]]);
  await controller.sendZap({ amount: 1000 });
  assert.deepEqual(attempts, [1000, 300, 300]);
  assert.deepEqual(pending(controller), []);
}

console.log("zap-split-rules tests passed");
