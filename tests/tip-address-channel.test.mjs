// The tip form on a creator's page: its own button and form, stand-in relays,
// made-up keys, and a stand-in wallet that only writes down what it is told.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as NostrTools from "nostr-tools";

const WALLET = `
export const ensureWallet = async () => ({});
export const sendPayment = async (invoice, { amountSats, again }) => {
  if (again) {
    globalThis.__again = (globalThis.__again || 0) + 1; // The wallet knows this invoice.
    return { result: null };
  }
  const error = globalThis.__wallet?.(invoice);
  if (!error || error.paymentUnclear) globalThis.__paid.push([invoice, amountSats]);
  if (error) throw error;
  return { result: { preimage: "ab".repeat(32) } };
};
export const resetWalletClient = () => {};
export const __TESTING__ = {};`;
registerHooks({
  load: (url, context, next) =>
    url.endsWith("/js/payments/nwcClient.js")
      ? { format: "module", source: WALLET, shortCircuit: true }
      : next(url, context),
});

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters, nip19 } = NostrTools;
const secret = generateSecretKey();
const creator = getPublicKey(secret);
const profile = (address, created_at) =>
  JSON.parse(JSON.stringify(finalizeEvent({ kind: 0, tags: [], created_at, content: JSON.stringify({ name: "sam", lud16: address }) }, secret)));

const { window: page } = new JSDOM(`<body>${await readFile(new URL("../views/channel-profile.html", import.meta.url), "utf8")}</body>`, {
  url: `https://bitvid.example/#view=channel-profile&npub=${nip19.npubEncode(creator)}`,
  pretendToBeVisual: true,
});
page.NostrTools = NostrTools;
const paid = (globalThis.__paid = []);
let noInvoiceFrom = "";
const standInHost = async (address) => {
  const url = new URL(address);
  const name = url.pathname.split("/").at(-1);
  if (url.pathname.startsWith("/pay/")) {
    return { ok: name !== noInvoiceFrom, status: 500, json: async () => ({ pr: name }) };
  }
  const body = { tag: "payRequest", callback: `https://pay.example/pay/${name}`, minSendable: 1000, maxSendable: 1e9, metadata: "[]" };
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};
globalThis.fetch = page.fetch = standInHost;
for (const [name, value] of Object.entries({
  window: page, document: page.document, HTMLElement: page.HTMLElement, Element: page.Element, Node: page.Node,
  CustomEvent: page.CustomEvent, Event: page.Event, location: page.location, history: page.history,
  getComputedStyle: page.getComputedStyle, requestAnimationFrame: page.requestAnimationFrame, NostrTools,
})) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

// The other kinds of elements that the page's own scripts name.
for (const name of Object.getOwnPropertyNames(page)) {
  if (/^(HTML|SVG)\w*Element$/.test(name)) globalThis[name] ??= page[name];
}
globalThis.ResizeObserver = page.ResizeObserver = globalThis.IntersectionObserver = page.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { nostrClient } = await import("../js/nostrClientFacade.js");
const { relayManager } = await import("../js/relayManager.js");
const { setApplication } = await import("../js/applicationContext.js");
const { getPlatformLightningAddress } = await import("../js/payments/platformAddress.js");
const { calculateZapShares } = await import("../js/payments/zapSharedState.js");
const { initChannelProfileView } = await import("../js/channelProfile.js");

const urls = ["wss://one.example", "wss://two.example"];
const relays = new Map(urls.map((url) => [url, { up: true, events: [] }]));
const answers = (url, filters) => relays.get(url).events.filter((event) => matchFilters(filters, event));
const nothing = { on() {}, unsub() {}, close() {} };
relayManager.setEntries(urls.map((url) => ({ url, mode: "both" })), { allowEmpty: false, updateClient: false });
Object.assign(nostrClient, {
  relays: urls,
  readRelays: urls,
  pool: {
    ensureRelay: async (url) => {
      if (!relays.get(url)?.up) throw new Error("connection failed");
      return {
        subscribe(filters, { onevent, oneose }) {
          queueMicrotask(() => {
            answers(url, filters).forEach((event) => onevent({ ...event }));
            oneose();
          });
          return nothing;
        },
      };
    },
    list: async (from, filters) => from.filter((url) => relays.get(url)?.up).flatMap((url) => answers(url, filters)),
    sub: () => nothing,
    subscribeMany: () => nothing,
  },
});
const said = [];
setApplication({
  pubkey: "b".repeat(64),
  normalizeHexPubkey: (value) => value,
  isUserLoggedIn: () => true,
  hasActiveWalletConnection: () => true,
  getActiveNwcSettings: () => ({ nwcUri: "nostr+walletconnect://example" }),
  showError: (message) => said.push(message),
  showSuccess: (message) => said.push(message),
});

const $ = (id) => document.getElementById(id);
const until = async (check, what) => {
  for (let i = 0; i < 1200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), what);
};
const send = async () => {
  $("zapForm").dispatchEvent(new page.Event("submit", { bubbles: true, cancelable: true }));
  await until(() => !$("zapSendBtn").disabled, "sending is over");
};
const amount = () => {
  $("zapAmountInput").value = "1000";
  $("zapAmountInput").dispatchEvent(new page.Event("input"));
};

after(() => assert.deepEqual(refused, [], "nothing left this machine"));

test("a creator's page: the checked address, and a second press of Send pays only the missing part", { timeout: 60000 }, async () => {
  const bitvid = (await getPlatformLightningAddress({ forceRefresh: false })).split("@")[0];
  const { creatorShare, platformShare } = calculateZapShares(1000);
  // What the page shows first isn't the newest that the creator signed.
  for (const relay of relays.values()) relay.events = [profile("old@pay.example", 100)];
  void initChannelProfileView();
  await until(() => $("channelLightning").textContent === "old@pay.example", "the profile is shown");

  // No relay answers: nothing is sent.
  for (const relay of relays.values()) relay.up = false;
  $("zapButton").click();
  await until(() => $("zapButton").getAttribute("aria-expanded") === "true" && $("zapControls"), "the form is open");
  await new Promise((resolve) => setTimeout(resolve, 50));
  amount();
  await send();
  assert.equal($("zapStatus").textContent, "bitvid couldn't check this creator's address. Nothing was sent. Try again.");
  assert.deepEqual(paid, []);

  // One answers with a newer profile; bitvid's part gets no invoice.
  relays.get(urls[1]).up = true;
  relays.get(urls[1]).events = [profile("sam@pay.example", 200)];
  noInvoiceFrom = bitvid;
  await send();
  assert.deepEqual(paid, [["sam", creatorShare]]);
  assert.equal($("channelLightning").textContent, "sam@pay.example");
  assert.match($("zapStatus").textContent, /^The creator was paid\. bitvid's part wasn't sent\./);

  // Pressing Send again pays what is missing, and nothing twice.
  noInvoiceFrom = "";
  await send();
  assert.deepEqual(paid, [["sam", creatorShare], [bitvid, platformShare]]);
});

test("a creator's page: Send again pays only what is still open, and asks when that isn't known", { timeout: 60000 }, async () => {
  const bitvid = (await getPlatformLightningAddress({ forceRefresh: false })).split("@")[0];
  const { creatorShare, platformShare } = calculateZapShares(1000);
  const parts = [["sam", creatorShare], [bitvid, platformShare]];
  const button = (name) => [...$("zapForm").querySelectorAll("button")].find((el) => el.textContent.trim() === name);
  const press = async (name) => {
    assert.ok(button(name), `there is "${name}"`);
    button(name).click();
    await until(() => !$("zapSendBtn").disabled, "it is over");
  };
  const submit = () => $("zapForm").dispatchEvent(new page.Event("submit", { bubbles: true, cancelable: true }));
  const anew = () => {
    paid.length = 0;
    delete $("zapSendBtn").dataset.completed;
    amount();
  };

  // The wallet's limit holds bitvid's part back.
  anew();
  globalThis.__wallet = (to) => (to === bitvid ? Object.assign(new Error("Quota exceeded"), { code: "QUOTA_EXCEEDED" }) : null);
  await send();
  await send();
  amount(); // Typing an amount doesn't begin a new tip either.
  assert.equal($("zapAmountInput").value, String(platformShare));
  assert.equal($("zapAmountInput").readOnly, true);
  assert.equal($("zapSplitSummary").textContent, `Still open: bitvid's ${platformShare} sats.`);
  assert.ok(button("Don't send the rest"));
  globalThis.__wallet = null;
  await send();
  assert.deepEqual(paid, parts);

  // No answer for the creator's part, but the wallet paid it: the same invoice
  // goes out again, the wallet knows it, and bitvid's part follows.
  const silent = () => Object.assign(new Error("Your wallet didn't answer."), { paymentUnclear: true });
  anew();
  globalThis.__wallet = silent;
  await send();
  assert.deepEqual(paid, parts.slice(0, 1), "bitvid's part waits");
  assert.equal($("zapStatus").textContent, "Your wallet didn't answer.");
  globalThis.__wallet = null;
  await send();
  assert.deepEqual(paid, parts);
  assert.equal(globalThis.__again, 1);

  // The invoice is over: a new one only after a press of its own.
  const { now } = Date;
  const later = () => (Date.now = () => now() + 2 * 3600e3);
  anew();
  globalThis.__wallet = silent;
  await send();
  globalThis.__wallet = null;
  later();
  submit();
  await until(() => button("Don't send"), "it asks");
  assert.deepEqual(paid, parts.slice(0, 1));
  await press("Don't send");
  assert.deepEqual(paid, parts.slice(0, 1));
  assert.equal($("zapStatus").textContent, "Nothing more is sent.");
  assert.equal($("zapAmountInput").readOnly, false);

  Date.now = now;
  anew();
  globalThis.__wallet = silent;
  await send();
  globalThis.__wallet = null;
  later();
  submit();
  await until(() => button("Send it again"), "it asks");
  await press("Send it again");
  await until(() => paid.length === 3, "all is sent");
  Date.now = now;
  assert.deepEqual(paid, [parts[0], ...parts]);
});
