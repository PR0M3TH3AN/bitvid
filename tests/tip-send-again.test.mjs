// "Send" again pays only what is still open: the player's own tip form and its
// buttons, with a stand-in wallet that only writes down what it is told.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { readFile } from "node:fs/promises";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const { window: page } = new JSDOM(`<body>${await readFile(new URL("../components/video-modal.html", import.meta.url), "utf8")}</body>`, {
  url: "https://bitvid.example/",
  pretendToBeVisual: true,
});
const none = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const everything = { window: page, document: page.document, ResizeObserver: none, IntersectionObserver: none };
for (const name of Object.getOwnPropertyNames(page)) {
  if (/^(HTML\w*Element|Element|Node|Event|CustomEvent)$/.test(name)) everything[name] = page[name];
}
everything.getComputedStyle = page.getComputedStyle;
for (const [name, value] of Object.entries(everything)) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
globalThis.fetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () => ({ tag: "payRequest", callback: `${url}/pay`, minSendable: 1000, maxSendable: 1e9, metadata: "[]" }),
  text: async () => "",
});

const { ZapController: TipForm } = await import("../js/ui/components/video-modal/zapController.js");
const { default: ZapController } = await import("../js/ui/zapController.js");
const { splitAndZap } = await import("../js/payments/zapSplit.js");
const { calculateZapShares, setCachedPlatformLightningAddress } = await import("../js/payments/zapSharedState.js");
const { PAYMENT_UNANSWERED_MESSAGE } = await import("../js/payments/paymentOutcome.js");

const SAM = "sam@pay.example";
const BITVID = "bitvid@pay.example";
const { creatorShare, platformShare } = calculateZapShares(1000);
const $ = (id) => page.document.getElementById(id);
const status = () => $("modalZapStatus").textContent;
const button = (name) => [...$("modalZapForm").querySelectorAll("button")].find((el) => el.textContent.trim() === name);
const settled = async () => {
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

let videos = 0;
let controller;
let form;
let paid; // what the wallet paid, whether it says so or not
let wallet; // (to, again) => error, or nothing when it pays and says so
let invoices; // invoice -> to whom
let paidInvoices;
let sent; // every invoice the wallet was handed
let video;

const unanswered = () => Object.assign(new Error(PAYMENT_UNANSWERED_MESSAGE), { paymentUnclear: true });
const limit = () => Object.assign(new Error("Quota exceeded"), { code: "QUOTA_EXCEEDED" });

/** A wallet: an invoice is paid at most once, as Lightning has it. */
async function sendPayment(invoice, { amountSats, again = false }) {
  const to = invoices.get(invoice);
  sent.push(invoice);
  if (again && paidInvoices.has(invoice)) return { result: null };
  const error = wallet(to, again);
  if (!error || error.paidAnyway) {
    paidInvoices.add(invoice);
    paid.push([to, amountSats]);
  }
  if (error) throw error;
  return { result: { preimage: "ab".repeat(32) } };
}
const paidSilently = () => Object.assign(unanswered(), { paidAnyway: true });

async function send(amount) {
  if (amount) {
    $("modalZapAmountInput").value = String(amount);
    $("modalZapAmountInput").dispatchEvent(new page.Event("input"));
  }
  $("modalZapForm").dispatchEvent(new page.Event("submit", { bubbles: true, cancelable: true }));
  await settled();
}
async function press(name) {
  assert.ok(button(name), `there is "${name}"`);
  button(name).click();
  await settled();
}

const root = page.document.body.firstElementChild;
const events = {
  "video:zap": ({ amount, comment }) => void controller.sendZap({ amount, comment }),
  "zap:amount-change": ({ amount }) => controller.setAmount(amount),
  "zap:open": () => controller.open(),
  "zap:close": () => controller.close(),
};
form = new TipForm({
  modal: { document: page.document, window: page, activeVideo: {}, dispatch: (name, detail) => events[name]?.(detail) },
});
form.initialize({ playerModal: root });

beforeEach(async () => {
  paid = [];
  sent = [];
  invoices = new Map();
  paidInvoices = new Set();
  wallet = () => {};
  videos += 1;
  video = { id: `v${videos}`, pubkey: "a".repeat(64), tags: [], lightningAddress: SAM };
  setCachedPlatformLightningAddress(BITVID);
  controller = new ZapController({
    videoModal: form,
    getCurrentVideo: () => video,
    getActiveNwcSettings: () => ({ nwcUri: "nostr+walletconnect://example" }),
    isUserLoggedIn: () => true,
    hasActiveWalletConnection: () => true,
    payments: { readCreatorAddress: async () => SAM, sendPayment },
    splitAndZap: (tip, { lnurl, platformAddress }) => {
      let to = "";
      return splitAndZap(tip, {
        platformAddress,
        validator: { validateZapReceipt: async () => ({ status: "skipped" }) },
        lnurl: {
          ...lnurl,
          resolveLightningAddress: (address) => {
            to = address;
            return { ...lnurl.resolveLightningAddress(address), address };
          },
          encodeLnurlBech32: () => "lnurl1test",
          requestInvoice: async () => {
            const invoice = `lnbc-test-${invoices.size}`;
            invoices.set(invoice, to);
            return { invoice };
          },
        },
        wallet: {
          ensureWallet: async () => ({}),
          sendPayment,
        },
      });
    },
  });
  controller.resetState();
  await form.openZapDialog();
  await settled();
});
after(() => assert.deepEqual(refused, [], "nothing left this machine"));

const sam = [SAM, creatorShare];
const bitvid = [BITVID, platformShare];

test("the wallet's limit holds bitvid's part back: Send pays only that part, however often", async () => {
  wallet = (to) => (to === BITVID ? limit() : undefined);
  await send(1000);
  await send();
  assert.deepEqual(paid, [sam]);
  wallet = () => {};
  await send();
  assert.deepEqual(paid, [sam, bitvid]);
});

test("another amount is typed while bitvid's part is open: Send still pays only that part", async () => {
  wallet = (to) => (to === BITVID ? limit() : undefined);
  await send(1000);
  const field = $("modalZapAmountInput");
  assert.equal(field.readOnly, true);
  assert.equal(field.value, String(platformShare));
  assert.equal($("modalZapSplitSummary").textContent, `Still open: bitvid's ${platformShare} sats.`);
  wallet = () => {};
  field.value = "500";
  field.dispatchEvent(new page.Event("input"));
  assert.equal(field.value, String(platformShare), "the form shows what Send will pay");
  await send();
  assert.deepEqual(paid, [sam, bitvid]);
  assert.equal(field.readOnly, false);
  assert.equal(button("Don't send the rest"), undefined);
});

test("\"Don't send the rest\" lets go of it, and the form is free for a new tip", async () => {
  wallet = (to) => (to === BITVID ? limit() : undefined);
  await send(1000);
  await press("Don't send the rest");
  assert.deepEqual(paid, [sam]);
  assert.equal(status(), "Nothing more is sent.");
  assert.equal($("modalZapAmountInput").readOnly, false);
  assert.equal(button("Don't send the rest"), undefined);
  wallet = () => {};
  const half = calculateZapShares(500);
  await send(500);
  assert.deepEqual(paid, [sam, [SAM, half.creatorShare], [BITVID, half.platformShare]]);
});

test("nothing was paid: another amount begins anew", async () => {
  wallet = limit;
  await send(1000);
  assert.equal(status(), "Nothing was sent. Your wallet's limit is reached. Raise it, then press Send again.");
  assert.ok(button("Send"), "the button has the name that the line says");
  wallet = () => {};
  const { creatorShare: less, platformShare: rest } = calculateZapShares(500);
  await send(500);
  assert.deepEqual(paid, [[SAM, less], [BITVID, rest]]);
});

test("no answer, but it paid: the same invoice goes out again, then bitvid's part", async () => {
  wallet = paidSilently;
  await send(1000);
  assert.deepEqual(paid, [sam], "bitvid's part waits");
  assert.equal(status(), PAYMENT_UNANSWERED_MESSAGE);
  assert.equal(
    $("modalZapSplitSummary").textContent,
    `Not clear yet: the creator's ${creatorShare} sats. Still open: bitvid's ${platformShare} sats.`
  );
  wallet = () => {};
  await send();
  assert.equal(status(), "The creator was paid, and bitvid's part too.");
  assert.deepEqual(paid, [sam, bitvid]);
  assert.deepEqual(sent, ["lnbc-test-0", "lnbc-test-0", "lnbc-test-1"]);
});

test("no answer, and it didn't pay: the same invoice is paid with the next Send", async () => {
  wallet = unanswered;
  await send(1000);
  assert.deepEqual(paid, []);
  wallet = () => {};
  await send();
  assert.deepEqual(paid, [sam, bitvid]);
  assert.equal(sent[1], sent[0]);
});

test("silent again and again: one invoice, whatever amount is typed", async () => {
  wallet = unanswered;
  await send(1000);
  await send(2000);
  await send();
  assert.deepEqual(new Set(sent), new Set(["lnbc-test-0"]));
});

test("a refusal of the same invoice says nothing about the try before it", async () => {
  wallet = unanswered;
  await send(1000);
  wallet = limit;
  await send();
  assert.match(status(), /Your wallet may have paid this already\. Look there first\.$/);
  await send();
  assert.deepEqual(new Set(sent), new Set(["lnbc-test-0"]), "no new invoice");
});

test("the wallet says that it wasn't paid: Send gets a new invoice", async () => {
  wallet = unanswered;
  await send(1000);
  wallet = () => Object.assign(new Error("Your wallet says this wasn't paid."), { notPaid: true });
  await send();
  wallet = () => {};
  await send();
  assert.deepEqual(paid, [sam, bitvid]);
  assert.equal(sent.at(-2), "lnbc-test-1");
});

test("no answer for bitvid's part: the page says that the creator was paid", async () => {
  wallet = (to) => (to === BITVID ? paidSilently() : undefined);
  await send(1000);
  assert.match(status(), /^The creator was paid\. bitvid's part isn't clear\. Your wallet didn't answer\./);
  await send();
  assert.deepEqual(paid, [sam, bitvid]);
});

test("the invoice is over: a new one only after a press of its own", async (t) => {
  const now = Date.now();
  wallet = unanswered;
  await send(1000);
  t.mock.method(Date, "now", () => now + 2 * 3600e3);
  wallet = () => {};
  await send();
  assert.deepEqual(sent, ["lnbc-test-0"], "nothing goes out before the answer");
  assert.equal(
    status(),
    `The creator's ${creatorShare} sats may have been paid already. Look in your wallet first. "Send it again" also sends bitvid's ${platformShare} sats.`
  );
  assert.ok(button("Send").classList.contains("hidden"));
  assert.equal(button("Don't send the rest"), undefined, "one question at a time");
  // Closing the form is no answer: nothing goes out, and it asks again.
  form.closeZapDialog();
  await settled();
  assert.equal(button("Send it again"), undefined);
  await form.openZapDialog();
  await settled();
  assert.equal(status(), PAYMENT_UNANSWERED_MESSAGE, "it still says so");
  await send();
  await press("Send it again");
  assert.deepEqual(paid, [sam, bitvid]);
  assert.deepEqual(sent, ["lnbc-test-0", "lnbc-test-1", "lnbc-test-2"]);
});

test("bitvid's part alone may have been paid: the question names only that", async (t) => {
  const now = Date.now();
  wallet = (to) => (to === BITVID ? unanswered() : undefined);
  await send(1000);
  t.mock.method(Date, "now", () => now + 2 * 3600e3);
  await send();
  assert.equal(status(), `bitvid's ${platformShare} sats may have been paid already. Look in your wallet first.`);
  await press("Don't send");
});

test("the invoice is over and the person doesn't want it sent again", async (t) => {
  const now = Date.now();
  wallet = paidSilently;
  await send(1000);
  t.mock.method(Date, "now", () => now + 2 * 3600e3);
  wallet = () => {};
  await send();
  await press("Don't send");
  assert.deepEqual(paid, [sam]);
  assert.equal(status(), "Nothing more is sent.");
  assert.equal($("modalZapAmountInput").readOnly, false);
  assert.equal(button("Don't send the rest"), undefined);
  assert.ok(!button("Send").classList.contains("hidden"));
});

test("what is open belongs to its own video, and is there again on the way back", async () => {
  const first = video;
  wallet = paidSilently;
  await send(1000);
  video = { ...first, id: "another" };
  controller.resetState();
  await form.openZapDialog();
  await settled();
  wallet = () => {};
  assert.equal(status(), "");
  await send(1000);
  assert.deepEqual(paid, [sam, sam, bitvid], "the other video gets a tip of its own");
  video = first;
  controller.resetState();
  controller.open();
  await settled();
  assert.equal(status(), PAYMENT_UNANSWERED_MESSAGE);
  await send();
  assert.deepEqual(paid, [sam, sam, bitvid, bitvid]);
});

test("another author's video with the same root id has nothing open", async () => {
  video.videoRootId = "holiday";
  wallet = unanswered;
  await send(1000);
  video = { ...video, id: "other", pubkey: "c".repeat(64) };
  controller.resetState();
  await form.openZapDialog();
  await settled();
  assert.equal($("modalZapAmountInput").readOnly, false);
  wallet = () => {};
  await send(1000);
  assert.equal(sent.at(-2), "lnbc-test-1", "a tip of its own, with its own invoice");
  assert.deepEqual(paid, [sam, bitvid]);
});

test("a tip is still on its way and the video is opened again: no second one starts", async () => {
  let answer;
  const slow = new Promise((resolve) => (answer = resolve));
  controller.splitAndZap = async () => {
    sent.push("slow");
    await slow;
    throw new Error("Nothing was sent.");
  };
  void send(1000);
  await settled();
  controller.resetState();
  await send(1000);
  assert.deepEqual(sent, ["slow"]);
  assert.equal(status(), "Your last tip here is still on its way.");
  answer();
  await settled();
});
