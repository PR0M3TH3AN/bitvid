import "./test-helpers/setup-localstorage.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { nostrClient } from "../js/nostrClientFacade.js";
import { subscriptions } from "../js/subscriptions.js";
import { profileCache } from "../js/state/profileCache.js";

const ME = "a".repeat(64);
const CREATOR = "b".repeat(64);
const MESSAGE = "Couldn't get your subscriptions. They aren't lost.";
const LIST = { id: "list-1", pubkey: ME, created_at: 100, content: "cipher", tags: [] };

const saved = {};
let manager;
let published;
let answer;
let readable;

beforeEach(() => {
  const { window } = new JSDOM('<div id="subs"></div>');
  for (const key of ["document", "HTMLElement"]) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  }
  saved.fetch = nostrClient.fetchListIncrementally;
  saved.pool = nostrClient.pool;
  // Relays that answer, and hold nothing.
  nostrClient.pool = {
    ensureRelay: async () => ({
      subscribe: (_filters, { oneose }) => {
        queueMicrotask(oneose);
        return { close() {} };
      },
    }),
  };
  saved.cache = profileCache.getProfileData;
  profileCache.getProfileData = () => null;
  answer = async () => [LIST];
  readable = false;
  nostrClient.fetchListIncrementally = (...args) => answer(...args);

  manager = new subscriptions.constructor();
  manager.ensureSubscriptionListSubscription = () => {};
  manager.scheduleDecryptRetry = () => {};
  manager.saveToCache = () => {};
  manager.refreshActiveFeed = async () => null;
  manager.decryptSubscriptionEvent = async () =>
    readable
      ? { ok: true, plaintext: JSON.stringify([["p", CREATOR]]) }
      : { ok: false, error: Object.assign(new Error("no"), { code: "subscriptions-decrypt-failed" }) };
  published = [];
  manager.publishSubscriptionList = async () => {
    published.push(Array.from(manager.subscribedPubkeys));
  };
});

afterEach(() => {
  nostrClient.fetchListIncrementally = saved.fetch;
  nostrClient.pool = saved.pool;
  profileCache.getProfileData = saved.cache;
  for (const key of ["document", "HTMLElement"]) {
    if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
    else delete globalThis[key];
  }
});

const page = () => document.getElementById("subs");

test("a list that can't be read says so, and offers to try again", async () => {
  await manager.showSubscriptionVideos(ME, "subs");
  assert.match(page().textContent, new RegExp(MESSAGE));
  assert.doesNotMatch(page().textContent, /No subscriptions found/);
  assert.equal(page().querySelector("button")?.textContent, "Try again");
});

test("relays that don't answer say the same", async () => {
  answer = async () => {
    throw Object.assign(new Error("All relays failed to fetch list."), { code: "fetch-failed" });
  };
  await manager.showSubscriptionVideos(ME, "subs");
  assert.match(page().textContent, new RegExp(MESSAGE));
});

test("Try again reads the list once more", async () => {
  await manager.showSubscriptionVideos(ME, "subs");
  const again = [];
  manager.showSubscriptionVideos = async (...args) => again.push(args);
  page().querySelector("button").click();
  assert.equal(again.length, 1);
  assert.deepEqual(again[0].slice(0, 2), [ME, "subs"]);
});

test("somebody without a list still reads that there are none", async () => {
  answer = async () => [];
  await manager.showSubscriptionVideos(ME, "subs");
  assert.match(page().textContent, /No subscriptions found/);
  assert.equal(page().querySelector("button"), null);
});

test("subscribing never replaces a list that couldn't be read", async () => {
  await assert.rejects(manager.toggleChannel(CREATOR, ME), { code: "subscriptions-not-loaded" });
  await assert.rejects(manager.addChannel(CREATOR, ME), { code: "subscriptions-not-loaded" });
  await assert.rejects(manager.removeChannel(CREATOR, ME), { code: "subscriptions-not-loaded" });
  assert.deepEqual(published, []);
  assert.equal(manager.isSubscribed(CREATOR), false);
});

test("an empty answer after an unreadable list doesn't pass for an empty list", async () => {
  await manager.ensureLoaded(ME);
  answer = async () => [];
  await assert.rejects(manager.addChannel(CREATOR, ME), { code: "subscriptions-not-loaded" });
  assert.deepEqual(published, []);
});

test("once the list is read, subscribing keeps everybody in it", async () => {
  await manager.ensureLoaded(ME);
  readable = true;
  await manager.addChannel("c".repeat(64), ME);
  assert.deepEqual(published, [[CREATOR, "c".repeat(64)]]);
});

test("a first subscription works for somebody without a list", async () => {
  answer = async () => [];
  await manager.addChannel(CREATOR, ME);
  assert.deepEqual(published, [[CREATOR]]);
});
