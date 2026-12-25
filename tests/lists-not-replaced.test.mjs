// A list that is saved replaces the one the relays hold. These tests play a few
// relays, some of them silent, and look at what they hold afterwards.
import "./test-helpers/setup-localstorage.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as NostrTools from "nostr-tools";

globalThis.window ??= globalThis;
window.NostrTools = NostrTools;
const { nostrClient } = await import("../js/nostrClientFacade.js");
const { setActiveSigner, clearActiveSigner } = await import("../js/nostr/client.js");
const { relayManager } = await import("../js/relayManager.js");
const { profileCache } = await import("../js/state/profileCache.js");
const { subscriptions } = await import("../js/subscriptions.js");
const { userBlocks } = await import("../js/userBlocks.js");
const { HashtagPreferencesService } = await import(
  "../js/services/hashtagPreferencesService.js"
);
const { askEveryRelay } = await import("../js/nostr/askEveryRelay.js");

const { finalizeEvent, getPublicKey, matchFilters, nip44 } = NostrTools;
const secret = Uint8Array.from(Buffer.from("7b".repeat(32), "hex"));
const ME = getPublicKey(secret);
const conversation = nip44.v2.utils.getConversationKey(secret, ME);
const seal = (text) => nip44.v2.encrypt(text, conversation);
const open = (text) => nip44.v2.decrypt(text, conversation);
const [ANNA, BEN, CARA] = ["1", "2", "3"].map((digit) => digit.repeat(64));
const [ONE, TWO, THREE] = ["one", "two", "three"].map((n) => `wss://${n}.example`);
const OLD = 1700000000;

let relays; // url -> { up, events, picky, neverConfirms }
let manager;
let topics;
const saved = {};

const slot = (e) => `${e.kind}:${e.tags.find((t) => t[0] === "d")?.[1] || ""}`;
const hold = (url, event) => {
  const { events } = relays[url];
  const index = events.findIndex((e) => slot(e) === slot(event));
  if (index < 0) events.push(event);
  else if (events[index].created_at < event.created_at) events[index] = event;
};
const sign = (kind, tags, content = "", created_at = OLD) =>
  finalizeEvent({ kind, tags, content, created_at }, secret);
const people = (...keys) => JSON.stringify(keys.map((key) => ["p", key]));
const subscriptionList = (...keys) =>
  sign(30000, [["d", "subscriptions"], ["encrypted", "nip44_v2"]], seal(people(...keys)));
const heldList = (url, kind) => relays[url].events.find((e) => e.kind === kind);
const peopleAt = (url, kind = 30000) => {
  const event = heldList(url, kind);
  if (!event) return null;
  return JSON.parse(open(event.content))
    .filter((tag) => tag[0] === "p")
    .map((tag) => tag[1])
    .sort();
};

const pool = {
  ensureRelay: async (url) => {
    if (!relays[url]?.up) throw new Error("connection failed");
    return {
      subscribe(filters, { onevent, oneose, onclose }) {
        queueMicrotask(() => {
          // Some relays refuse a request that names no kinds.
          if (relays[url].picky && filters.some((f) => !f.kinds)) return onclose("blocked");
          relays[url].events.filter((e) => matchFilters(filters, e)).forEach(onevent);
          oneose();
        });
        return { close() {} };
      },
    };
  },
  publish: (urls, event) =>
    urls.map(async (url) => {
      if (!relays[url]?.up) throw new Error("connection failed");
      // What the page's library says when a relay never answers.
      if (relays[url].neverConfirms) throw new Error("publish timed out");
      hold(url, event);
      return "ok";
    }),
  list: async () => [],
};

// An account that was on Nostr before: one relay holds its profile.
const wasHereBefore = () => hold(ONE, sign(0, [], JSON.stringify({ name: "Sample" })));

const dialog = () => document.querySelector('[role="dialog"]');
async function answerWith(label) {
  for (let i = 0; i < 200 && !dialog(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(dialog(), "the question should be open");
  const text = dialog().querySelector("p").textContent;
  if (label === null) {
    document.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Escape" }));
  } else {
    [...dialog().querySelectorAll("button")].find((b) => b.textContent === label).click();
  }
  return text;
}
const later = async (check) => {
  for (let i = 0; i < 300 && !check(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(check(), "this should have happened by now");
};
const newVisit = () => {
  manager.reset();
  manager = freshSubscriptions();
  userBlocks.reset();
  userBlocks.activePubkey = null;
};
function freshSubscriptions() {
  const next = new subscriptions.constructor();
  next.ensureSubscriptionListSubscription = () => {};
  next.refreshActiveFeed = async () => null;
  return next;
}

beforeEach(() => {
  localStorage.clear();
  const { window: dom } = new JSDOM("<body></body>");
  for (const key of ["document", "HTMLElement"]) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: dom[key], configurable: true, writable: true });
  }
  relays = {
    [ONE]: { up: true, events: [] },
    [TWO]: { up: true, events: [] },
    [THREE]: { up: true, events: [] },
  };
  saved.client = {
    pool: nostrClient.pool,
    relays: nostrClient.relays,
    writeRelays: nostrClient.writeRelays,
    pubkey: nostrClient.pubkey,
    fetchListIncrementally: nostrClient.fetchListIncrementally,
  };
  saved.entries = relayManager.getEntries();
  relayManager.setEntries(
    [ONE, TWO, THREE].map((url) => ({ url, mode: "both" })),
    { allowEmpty: false, updateClient: false },
  );
  Object.assign(nostrClient, {
    pool,
    relays: [ONE, TWO, THREE],
    writeRelays: [ONE, TWO, THREE],
    pubkey: ME,
    // Like the real one: silent relays look the same as empty ones.
    fetchListIncrementally: async ({ kind, dTag }) =>
      Object.values(relays)
        .filter((relay) => relay.up)
        .flatMap((relay) => relay.events)
        .filter(
          (e) => e.kind === kind && (!dTag || e.tags.some((t) => t[0] === "d" && t[1] === dTag)),
        ),
  });
  setActiveSigner({
    type: "nsec",
    pubkey: ME,
    canSign: () => true,
    signEvent: async (event) => finalizeEvent(event, secret),
    nip44Encrypt: async (_key, text) => seal(text),
    nip44Decrypt: async (_key, text) => open(text),
  });
  profileCache.memoryCache.clear();
  profileCache.setActiveProfile(ME);
  userBlocks.reset();
  userBlocks.activePubkey = null;
  userBlocks.ensureBlockListSubscription = () => null;
  manager = freshSubscriptions();
  topics = new HashtagPreferencesService();
  topics.ensureHashtagPreferencesSubscription = () => null;
});

afterEach(() => {
  manager.reset();
  topics.reset();
  userBlocks.reset();
  clearActiveSigner();
  Object.assign(nostrClient, saved.client);
  relayManager.setEntries(saved.entries, { allowEmpty: true, updateClient: false });
  for (const key of ["document", "HTMLElement"]) {
    if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
    else delete globalThis[key];
  }
});

test("only a relay's own end of list counts as an answer", async () => {
  const says = (handle) => ({
    subscribe: (_filters, handlers) => {
      queueMicrotask(() => handle(handlers));
      return { close() {} };
    },
  });
  const kinds = {
    "wss://ends": says(({ oneose }) => oneose()),
    "wss://refuses": says(({ onclose }) => onclose("auth-required")),
    "wss://silent": says(() => {}),
  };
  const answers = await askEveryRelay(
    { ensureRelay: async (url) => kinds[url] || Promise.reject(new Error("down")) },
    [...Object.keys(kinds), "wss://down"],
    [{}],
    { timeoutMs: 30 },
  );
  assert.deepEqual(answers.map((a) => a.answered), [true, false, false, false]);
});

test("everybody answers and there is no list: the first subscription is saved, no question", async () => {
  await manager.addChannel(ANNA, ME);
  assert.equal(dialog(), null);
  for (const url of [ONE, TWO, THREE]) assert.deepEqual(peopleAt(url), [ANNA]);
});

test("a list on a relay the usual read doesn't ask is found, and kept", async () => {
  hold(THREE, subscriptionList(BEN, CARA));
  nostrClient.fetchListIncrementally = async () => [];
  await manager.addChannel(ANNA, ME);
  assert.equal(dialog(), null);
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN, CARA]);
  assert.deepEqual(peopleAt(THREE), [ANNA, BEN, CARA]);
});

test("a list on a relay that only the person's relay list names is found", async () => {
  const FAR = "wss://far.example";
  relays[FAR] = { up: true, events: [subscriptionList(BEN)] };
  hold(ONE, sign(10002, [["r", FAR]]));
  nostrClient.fetchListIncrementally = async () => [];
  await manager.addChannel(ANNA, ME);
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN]);
});

test("a silent relay: Yes, try again asks once more and finds the list", async () => {
  wasHereBefore();
  hold(THREE, subscriptionList(BEN));
  relays[THREE].up = false;
  const saving = manager.addChannel(ANNA, ME);
  await later(dialog);
  relays[THREE].up = true;
  const text = await answerWith("Yes, try again");
  assert.equal(
    text,
    "We couldn't reach all of your relays. Have you subscribed to anybody on bitvid before?",
  );
  await saving;
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN]);
});

test("closing the question saves nothing", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  const saving = assert.rejects(manager.addChannel(ANNA, ME), {
    code: "list-not-saved",
    message: "Couldn't save that. Try again.",
  });
  await answerWith(null);
  await saving;
  assert.equal(peopleAt(ONE), null);
  assert.equal(manager.isSubscribed(ANNA), false);
});

test("nobody answers at all: no question, nothing saved", async () => {
  for (const relay of Object.values(relays)) relay.up = false;
  await assert.rejects(manager.addChannel(ANNA, ME), { code: "list-not-saved" });
  assert.equal(dialog(), null);
});

test("No, start now, and an older list turns up later: both are kept", async () => {
  wasHereBefore();
  hold(THREE, subscriptionList(BEN));
  relays[THREE].up = false;
  const saving = manager.addChannel(ANNA, ME);
  await answerWith("No, start now");
  await saving;
  assert.deepEqual(peopleAt(ONE), [ANNA]);

  // The relay is back before the next change: its list isn't written over.
  relays[THREE].up = true;
  await manager.addChannel(CARA, ME);
  assert.deepEqual(peopleAt(THREE), [BEN]);
  assert.equal(dialog(), null);

  newVisit();
  await manager.loadSubscriptions(ME);
  await later(() => peopleAt(THREE).length === 3);
  for (const url of [ONE, TWO, THREE]) {
    assert.deepEqual(peopleAt(url), [ANNA, BEN, CARA]);
  }
  assert.deepEqual(manager.getSubscribedAuthors().sort(), [ANNA, BEN, CARA]);
  assert.deepEqual(manager.ownList.waiting(ME), []);
});

test("a copy from an earlier visit isn't saved while the relays can't confirm it", async () => {
  hold(THREE, subscriptionList(BEN));
  await manager.loadSubscriptions(ME);
  hold(THREE, sign(30000, [["d", "subscriptions"], ["encrypted", "nip44_v2"]], seal(people(BEN, CARA)), OLD + 5));
  relays[THREE].up = false;
  newVisit();
  await assert.rejects(manager.addChannel(ANNA, ME), { code: "list-not-saved" });
  assert.equal(peopleAt(ONE), null);
  relays[THREE].up = true;
  await manager.addChannel(ANNA, ME);
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN, CARA]);
});

test("blocks have their own question, and hide at once either way", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  const saving = userBlocks.addBlock(ANNA, ME);
  const text = await answerWith(null);
  assert.equal(
    text,
    "We couldn't reach all of your relays. Have you blocked or muted anybody before, on bitvid or in another Nostr app?",
  );
  assert.deepEqual(await saving, { ok: true, onDevice: true });
  assert.equal(userBlocks.isBlocked(ANNA), true);
  assert.equal(heldList(ONE, 10000), undefined);

  // Still hidden at the next visit, and saved by itself once all have answered.
  relays[THREE].up = true;
  hold(THREE, sign(10000, [["encrypted", "nip44_v2"]], seal(people(BEN))));
  newVisit();
  await userBlocks.loadBlocks(ME);
  assert.equal(userBlocks.isBlocked(ANNA), true);
  await later(() => peopleAt(ONE, 10000)?.length === 2);
  assert.deepEqual(peopleAt(ONE, 10000), [ANNA, BEN]);
});

test("blocks: No, start now, and an older list turns up later", async () => {
  wasHereBefore();
  hold(THREE, sign(10000, [["word", "spoiler"], ["encrypted", "nip44_v2"]], seal(people(BEN))));
  relays[THREE].up = false;
  const saving = userBlocks.addBlock(ANNA, ME);
  await answerWith("No, start now");
  assert.deepEqual(await saving, { ok: true });
  assert.deepEqual(peopleAt(ONE, 10000), [ANNA]);

  relays[THREE].up = true;
  newVisit();
  await userBlocks.loadBlocks(ME);
  await later(() => peopleAt(THREE, 10000).length === 2);
  assert.deepEqual(peopleAt(ONE, 10000), [ANNA, BEN]);
  assert.ok(heldList(ONE, 10000).tags.some((t) => t[0] === "word" && t[1] === "spoiler"));
  assert.deepEqual(userBlocks.getBlockedPubkeys().sort(), [ANNA, BEN]);
});

test("blocking somebody keeps what other apps put into the shared list", async () => {
  const thread = "e".repeat(64);
  hold(ONE, sign(
    10000,
    [["p", CARA], ["word", "spoiler"], ["t", "politics"], ["e", thread], ["encrypted", "nip44_v2"]],
    seal(JSON.stringify([["p", BEN], ["word", "secret"], ["t", "ads"]])),
  ));
  await userBlocks.addBlock(ANNA, ME);
  const { tags, content } = heldList(TWO, 10000);
  const values = tags.filter((t) => t[0] !== "encrypted" && t[0] !== "client").map((t) => t.slice(0, 2));
  assert.deepEqual(values, [["p", CARA], ["word", "spoiler"], ["t", "politics"], ["e", thread]]);
  assert.deepEqual(JSON.parse(open(content)), [["p", BEN], ["p", ANNA], ["word", "secret"], ["t", "ads"]]);
});

test("a block list that can't be read is never replaced", async () => {
  hold(ONE, sign(10000, [["encrypted", "nip44_v2"]], "A".repeat(200)));
  assert.deepEqual(await userBlocks.addBlock(ANNA, ME), { ok: true, onDevice: true });
  assert.equal(userBlocks.isBlocked(ANNA), true);
  assert.equal(heldList(ONE, 10000).content, "A".repeat(200));
  assert.equal(heldList(TWO, 10000), undefined);
});

test("taking back a block that was only on this device needs no relay", async () => {
  for (const relay of Object.values(relays)) relay.up = false;
  await userBlocks.addBlock(ANNA, ME);
  assert.deepEqual(await userBlocks.removeBlock(ANNA, ME), { ok: true });
  assert.equal(userBlocks.isBlocked(ANNA), false);
  newVisit();
  await userBlocks.loadBlocks(ME);
  assert.equal(userBlocks.isBlocked(ANNA), false);
});

test("topics: a silent relay means nothing is saved, without a question", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  await topics.load(ME);
  await assert.rejects(topics.addInterest("music"), {
    message: "Couldn't save that. Try again.",
  });
  assert.equal(dialog(), null);
  assert.deepEqual(topics.getInterests(), []);
  assert.equal(heldList(ONE, 30015), undefined);
});

test("topics: an earlier list on another relay is kept", async () => {
  hold(THREE, sign(
    30015,
    [["d", "bitvid:tag-preferences"], ["encrypted", "nip44_v2"]],
    seal(JSON.stringify({ version: 1, interests: ["film"], disinterests: ["ads"] })),
  ));
  nostrClient.fetchListIncrementally = async () => [];
  await topics.load(ME);
  await topics.addInterest("music");
  const sent = JSON.parse(open(heldList(ONE, 30015).content));
  assert.deepEqual([sent.interests, sent.disinterests], [["film", "music"], ["ads"]]);
});

test("somebody new isn't asked: the list is started, the silent relay left alone", async () => {
  relays[THREE].up = false;
  await manager.addChannel(ANNA, ME);
  await userBlocks.addBlock(CARA, ME);
  await topics.load(ME);
  await topics.addInterest("music");
  assert.equal(dialog(), null);
  assert.deepEqual(peopleAt(ONE), [ANNA]);
  assert.deepEqual(peopleAt(ONE, 10000), [CARA]);
  assert.ok(heldList(ONE, 30015));
  for (const list of [manager.ownList, userBlocks.ownList, topics.ownList]) {
    assert.deepEqual(list.waiting(ME), [THREE]);
  }

  relays[THREE].up = true;
  await manager.addChannel(BEN, ME);
  assert.deepEqual(relays[THREE].events, []);
});

test("somebody who looked new had an older list after all: both are kept", async () => {
  hold(THREE, subscriptionList(BEN));
  hold(THREE, sign(
    30015,
    [["d", "bitvid:tag-preferences"], ["encrypted", "nip44_v2"]],
    seal(JSON.stringify({ version: 1, interests: ["film", "ads"], disinterests: [] })),
  ));
  relays[THREE].up = false;
  await manager.addChannel(ANNA, ME);
  await topics.load(ME);
  await topics.addDisinterest("ads");

  relays[THREE].up = true;
  newVisit();
  await manager.loadSubscriptions(ME);
  await later(() => peopleAt(THREE).length === 2);
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN]);
  topics.reset();
  await topics.load(ME);
  await later(() => topics.ownList.waiting(ME).length === 0 && !topics.ownList.joining);
  const sent = JSON.parse(open(heldList(THREE, 30015).content));
  assert.deepEqual([sent.interests, sent.disinterests], [["film"], ["ads"]]);
});

test("one answer isn't enough to call somebody new", async () => {
  relays[TWO].up = false;
  relays[THREE].up = false;
  const saving = assert.rejects(manager.addChannel(ANNA, ME), { code: "list-not-saved" });
  await answerWith(null);
  await saving;
});

test("anything signed before this visit means the question stays", async () => {
  hold(TWO, sign(1, [], "Hello"));
  relays[THREE].up = false;
  const saving = assert.rejects(manager.addChannel(ANNA, ME), { code: "list-not-saved" });
  await answerWith(null);
  await saving;
});

test("a waiting block survives a closed page, for this account only", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  const saving = userBlocks.addBlock(ANNA, ME);
  await answerWith(null);
  assert.deepEqual(await saving, { ok: true, onDevice: true });

  // A new page starts with a new manager; only what the device keeps is left.
  const other = new userBlocks.constructor();
  other.ensureBlockListSubscription = () => null;
  await other.loadBlocks("9".repeat(64));
  assert.equal(other.isBlocked(ANNA), false);
  other.reset();

  const nextPage = new userBlocks.constructor();
  nextPage.ensureBlockListSubscription = () => null;
  await nextPage.loadBlocks(ME);
  assert.equal(nextPage.isBlocked(ANNA), true);
  // Saved by one of the next loads, once every relay answers.
  relays[THREE].up = true;
  for (let i = 0; i < 20 && !peopleAt(THREE, 10000); i += 1) {
    await nextPage.loadBlocks(ME);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(peopleAt(THREE, 10000), [ANNA]);
  nextPage.reset();
});

test("topics: saving directly goes through the same check", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  await topics.load(ME);
  await assert.rejects(topics.publish({ pubkey: ME }), { code: "list-not-saved" });
  assert.equal(heldList(ONE, 30015), undefined);
});

test("pressing Block while the background is asking still gets the question", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  const list = userBlocks.ownList;
  await userBlocks.loadBlocks(ME);
  const background = assert.rejects(userBlocks._settleList(ME), { code: "list-not-saved" });
  const saving = userBlocks.addBlock(ANNA, ME);
  await answerWith("No, start now");
  await background;
  assert.deepEqual(await saving, { ok: true });
  assert.deepEqual(list.waiting(ME), [THREE]);
});

test("a relay that refuses broad requests still counts for the list", async () => {
  relays[ONE].picky = true;
  relays[TWO].picky = true;
  relays[THREE].picky = true;
  hold(TWO, subscriptionList(BEN));
  await manager.addChannel(ANNA, ME);
  assert.deepEqual(peopleAt(ONE), [ANNA, BEN]);
});

test("but it can't say that somebody is new", async () => {
  relays[TWO].picky = true;
  relays[THREE].up = false;
  const saving = assert.rejects(manager.addChannel(ANNA, ME), { code: "list-not-saved" });
  await answerWith(null);
  await saving;
});

// What an earlier visit kept on this device.
const keepBlocksHere = (...keys) =>
  profileCache.setProfileData(ME, "blocks", {
    privateBlocks: keys, publicMutes: [], blockedPubkeys: keys, createdAt: null, version: 2,
  });

test("blocks shown from an earlier visit: no question, and nothing is lost", async () => {
  keepBlocksHere(BEN);
  relays[THREE].up = false;
  assert.deepEqual(await userBlocks.addBlock(ANNA, ME), { ok: true, onDevice: true });
  assert.equal(dialog(), null);
  assert.deepEqual([BEN, ANNA].map((key) => userBlocks.isBlocked(key)), [true, true]);
  assert.equal(heldList(ONE, 10000), undefined);

  // The list was on the silent relay. Once that answers, both are saved.
  hold(THREE, sign(10000, [["encrypted", "nip44_v2"]], seal(people(BEN))));
  relays[THREE].up = true;
  newVisit();
  await userBlocks.loadBlocks(ME);
  await later(() => peopleAt(ONE, 10000)?.length === 2);
  assert.deepEqual(peopleAt(ONE, 10000), [ANNA, BEN]);
});

test("taking somebody off a kept list doesn't ask either", async () => {
  keepBlocksHere(BEN);
  relays[THREE].up = false;
  await assert.rejects(userBlocks.removeBlock(BEN, ME), { code: "list-not-saved" });
  assert.equal(dialog(), null);
  assert.equal(userBlocks.isBlocked(BEN), true);
});

test("a second block before the first is saved still gets the question", async () => {
  wasHereBefore();
  relays[THREE].up = false;
  for (const key of [ANNA, CARA]) {
    const saving = userBlocks.addBlock(key, ME);
    await answerWith(null);
    assert.deepEqual(await saving, { ok: true, onDevice: true });
  }
});

test("no relay confirms the save: a waiting block stays waiting, and is saved later", async () => {
  relays[THREE].up = false;
  wasHereBefore();
  const saving = userBlocks.addBlock(ANNA, ME);
  await answerWith(null);
  await saving;

  relays[THREE].up = true;
  Object.values(relays).forEach((relay) => { relay.neverConfirms = true; });
  await assert.rejects(userBlocks.publishBlockList(ME), { name: "RelayPublishError" });

  Object.values(relays).forEach((relay) => { relay.neverConfirms = false; });
  newVisit();
  await userBlocks.loadBlocks(ME);
  assert.equal(userBlocks.isBlocked(ANNA), true);
  await later(() => peopleAt(ONE, 10000)?.length === 1);
});

test("no relay confirms the save: a new subscription isn't shown as saved", async () => {
  Object.values(relays).forEach((relay) => { relay.neverConfirms = true; });
  await assert.rejects(manager.addChannel(ANNA, ME), { name: "RelayPublishError" });
  assert.equal(manager.isSubscribed(ANNA), false);
});
