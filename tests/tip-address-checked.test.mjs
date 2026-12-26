// The address of a tip: the newest profile that the creator signed counts.
// Stand-in relays, made-up keys, no payment leaves this process.
import "./test-helpers/only-this-machine.mjs";
import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import * as NostrTools from "nostr-tools";
import { refused } from "./test-helpers/only-this-machine.mjs";

globalThis.window ??= globalThis;
window.NostrTools = NostrTools;
globalThis.fetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () => ({ tag: "payRequest", callback: `${url}/pay`, minSendable: 1000, maxSendable: 1e9, metadata: "[]" }),
  text: async () => "",
});

const { nostrClient } = await import("../js/nostrClientFacade.js");
const { relayManager } = await import("../js/relayManager.js");
const { createListCheck } = await import("../js/nostr/listCheck.js");
const { default: ZapController } = await import("../js/ui/zapController.js");
const { splitAndZap } = await import("../js/payments/zapSplit.js");
const { calculateZapShares, setCachedPlatformLightningAddress } = await import("../js/payments/zapSharedState.js");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters } = NostrTools;
const [ONE, TWO, THREE] = ["one", "two", "three"].map((name) => `wss://${name}.example`);
const BITVID = "bitvid@pay.example";
const NOT_CHECKED = "bitvid couldn't check this creator's address. Nothing was sent. Try again.";
const { creatorShare, platformShare } = calculateZapShares(1000);

let relays; // url -> { up, events }
let creator;
let video;
let paid;
let statuses;
let fails;
let asked;
let controller;

const profile = (data, created_at, secret = creator) =>
  JSON.parse(JSON.stringify(finalizeEvent({ kind: 0, tags: [], created_at, content: JSON.stringify(data) }, secret)));
const wrong = (event) => ({ ...event, sig: "0".repeat(128) });
const everywhere = (event) => {
  for (const relay of Object.values(relays)) relay.events = [event];
};
const down = () => {
  for (const relay of Object.values(relays)) relay.up = false;
};
const send = () => controller.sendZap({ amount: 1000 });
const lastStatus = () => statuses.at(-1);

/** Another visit: what this module remembers is gone, the browser's storage stays. */
let visit = 0;
async function newVisit() {
  const { readCreatorAddress } = await import(`../js/payments/creatorAddress.js?visit=${(visit += 1)}`);
  controller = new ZapController({
    videoModal: new Proxy(
      { setZapStatus: (message) => message && statuses.push(message) },
      { get: (target, name) => target[name] ?? (() => {}) },
    ),
    getCurrentVideo: () => video,
    getActiveNwcSettings: () => ({ nwcUri: "nostr+walletconnect://example" }),
    isUserLoggedIn: () => true,
    payments: { readCreatorAddress },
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
            if (fails.invoice === to) throw new Error("No invoice");
            return { invoice: "lnbc-test" };
          },
        },
        wallet: {
          ensureWallet: async () => ({}),
          sendPayment: async (_invoice, { amountSats }) => {
            paid.push([to, amountSats]);
            return { result: { preimage: "ab".repeat(32) } };
          },
        },
      });
    },
  });
}

beforeEach(async () => {
  localStorage.clear();
  creator = generateSecretKey();
  paid = [];
  statuses = [];
  fails = {};
  asked = 0;
  relays = Object.fromEntries([ONE, TWO, THREE].map((url) => [url, { up: true, events: [] }]));
  video = { id: "v", pubkey: getPublicKey(creator), tags: [], lightningAddress: "sam@pay.example" };
  setCachedPlatformLightningAddress(BITVID);
  relayManager.setEntries([ONE, TWO, THREE].map((url) => ({ url, mode: "both" })), { allowEmpty: false, updateClient: false });
  Object.assign(nostrClient, {
    relays: [ONE, TWO, THREE],
    pool: {
      ensureRelay: async (url) => {
        asked += 1;
        if (!relays[url]?.up) throw new Error("connection failed");
        return {
          subscribe(filters, { onevent, oneose }) {
            queueMicrotask(() => {
              relays[url].events.filter((event) => matchFilters(filters, event)).forEach((event) => onevent({ ...event }));
              oneose();
            });
            return { close() {} };
          },
        };
      },
    },
  });
  await newVisit();
});

after(() => assert.deepEqual(refused, [], "nothing left this machine"));

test("a tip goes to the address the creator signed", async () => {
  everywhere(profile({ lud16: "sam@pay.example" }, 100));
  await send();
  assert.deepEqual(paid, [["sam@pay.example", creatorShare], [BITVID, platformShare]]);
});

test("a copy with a wrong signature isn't there: another relay's counts", async () => {
  relays[ONE].events = [wrong(profile({ lud16: "other@pay.example" }, 200))];
  relays[TWO].events = [profile({ lud16: "sam@pay.example" }, 100)];
  video.lightningAddress = "other@pay.example";
  await send();
  assert.deepEqual(paid.map(([to]) => to), ["sam@pay.example", BITVID]);
  assert.equal(video.lightningAddress, "sam@pay.example");
});

test("somebody else's profile doesn't count", async () => {
  relays[ONE].events = [{ ...profile({ lud16: "other@pay.example" }, 200, generateSecretKey()), pubkey: video.pubkey }];
  await send();
  assert.deepEqual(paid, []);
  assert.equal(lastStatus(), NOT_CHECKED);
});

test("only wrong copies: nothing is sent", async () => {
  everywhere(wrong(profile({ lud16: "sam@pay.example" }, 100)));
  await send();
  assert.deepEqual(paid, []);
  assert.equal(lastStatus(), NOT_CHECKED);
});

test("nobody answers: nothing is sent, and the next press asks again", async () => {
  everywhere(profile({ lud16: "sam@pay.example" }, 100));
  down();
  await send();
  assert.deepEqual(paid, []);
  assert.equal(lastStatus(), NOT_CHECKED);
  for (const relay of Object.values(relays)) relay.up = true;
  await send();
  assert.equal(paid.length, 2);
});

test("the newest of the genuine copies counts", async () => {
  relays[ONE].events = [profile({ lud16: "old@pay.example" }, 100)];
  relays[TWO].events = [profile({ lud16: "new@pay.example" }, 200)];
  relays[THREE].events = [profile({ lud16: "older@pay.example" }, 50)];
  await send();
  assert.equal(paid[0][0], "new@pay.example");
});

test("an older genuine copy doesn't replace the one this browser has checked", async () => {
  everywhere(profile({ lud16: "new@pay.example" }, 200));
  await send();
  everywhere(profile({ lud16: "old@pay.example" }, 100));
  await newVisit();
  await send();
  assert.deepEqual(paid.map(([to]) => to), ["new@pay.example", BITVID, "new@pay.example", BITVID]);
});

test("the newest profile has no address: nothing is sent", async () => {
  everywhere(profile({ name: "sam", lud16: "" }, 200));
  await send();
  assert.deepEqual(paid, []);
  assert.match(lastStatus(), /has not configured a Lightning address/);
});

test("the creator turns out to be paid at bitvid's address: said before anything is sent", async () => {
  everywhere(profile({ lud16: BITVID }, 200));
  await send();
  assert.deepEqual(paid, []);
  assert.match(lastStatus(), /all of it goes to bitvid\. Nothing was sent/);
  await send();
  assert.deepEqual(paid, [[BITVID, 1000]]);
});

test("the form asks when it opens, and sending uses that answer", async () => {
  everywhere(profile({ lud16: "sam@pay.example" }, 100));
  await controller.preloadLightningMetadata();
  assert.equal(asked, 3);
  await send();
  assert.equal(asked, 3);
  assert.equal(paid.length, 2);
});

test("another video opens while the address is read: the tip is for the first one", async () => {
  everywhere(profile({ lud16: "sam@pay.example" }, 100));
  const sending = send();
  video = { id: "w", pubkey: getPublicKey(generateSecretKey()), tags: [], lightningAddress: "next@pay.example" };
  await sending;
  assert.deepEqual(paid.map(([to]) => to), ["sam@pay.example", BITVID]);
  assert.equal(video.lightningAddress, "next@pay.example");
});

test("bitvid's part can't be sent: the page says the creator was paid, and a second press of Send pays only that part", async () => {
  everywhere(profile({ lud16: "sam@pay.example" }, 100));
  fails.invoice = BITVID;
  await send();
  assert.deepEqual(paid, [["sam@pay.example", creatorShare]]);
  assert.match(lastStatus(), /^The creator was paid\. bitvid's part wasn't sent\./);
  fails = {};
  down(); // The creator has been paid, so nothing has to be checked again.
  await newVisitKeepingRetry();
  await send();
  assert.deepEqual(paid, [["sam@pay.example", creatorShare], [BITVID, platformShare]]);
});

test("the pool passes on a genuine profile and no other", () => {
  const check = createListCheck({ verifyEvent: NostrTools.verifyEvent });
  const event = profile({ name: "sam" }, 100);
  assert.equal(check.passes(JSON.parse(JSON.stringify(event))), true);
  assert.equal(check.passes(wrong(event)), false);
});

async function newVisitKeepingRetry() {
  const retry = controller.modalZapRetryState;
  await newVisit();
  controller.modalZapRetryState = retry;
}
