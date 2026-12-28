// Scenario (SCN-late-answers):
//   Given the first account's lists are still on their way from a relay, or
//   still being opened by its signer,
//   When it signs out, or a second account comes in,
//   Then what arrives for the first is thrown away.

import "../test-helpers/setup-localstorage.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { nostrClient } from "../../js/nostrClientFacade.js";
import { setActiveSigner } from "../../js/nostr/client.js";
import { relayManager } from "../../js/relayManager.js";
import { profileCache } from "../../js/state/profileCache.js";
import { setPubkey } from "../../js/state/appState.js";
import { subscriptions } from "../../js/subscriptions.js";
import { userBlocks } from "../../js/userBlocks.js";
import { HashtagPreferencesService } from "../../js/services/hashtagPreferencesService.js";
import { NostrService } from "../../js/services/nostrService.js";

const RELAY = "wss://one.example";
const SEAL = "sealed:";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const person = (digit) => String(digit).repeat(64);

function account(digit, name) {
  const pubkey = person(digit);
  const friend = person(digit + 1);
  const blocked = person(digit + 2);
  const event = (kind, tags, content = "") => ({
    id: `${digit}${kind}`.padEnd(64, "0"),
    kind,
    pubkey,
    tags,
    content: content && SEAL + JSON.stringify(content),
    created_at: 1700000000,
    sig: "",
  });
  const sealed = ["encrypted", "nip44_v2"];
  return {
    pubkey,
    friend,
    blocked,
    topic: name,
    relay: `wss://${name}.example`,
    events: [
      event(30000, [["d", "subscriptions"], sealed], [["p", friend]]),
      event(10000, [sealed], [["p", blocked]]),
      event(30015, [["d", "bitvid:tag-preferences"], sealed], {
        version: 1,
        interests: [name],
        disinterests: [],
      }),
      event(10002, [["r", `wss://${name}.example`]]),
    ],
  };
}

const FIRST = account(1, "first");
const SECOND = account(5, "second");

async function change({ heldBackBy, next }) {
  localStorage.clear();
  let letGo;
  const gate = new Promise((resolve) => (letGo = resolve));
  const holds = (who, where) => who === FIRST && heldBackBy === where;

  const answer = async (filter) => {
    const filters = [filter].flat();
    const authors = filters.flatMap((f) => f.pubkey || f.authors || []);
    const kinds = filters.flatMap((f) => f.kind || f.kinds || []);
    const who = authors.includes(FIRST.pubkey) ? FIRST : SECOND;
    if (holds(who, "relay")) await gate;
    return who.events.filter((event) => kinds.includes(event.kind));
  };
  Object.assign(nostrClient, {
    pool: {
      list: (_relays, filter) => answer(filter),
      ensureRelay: async () => {
        throw new Error("no relay in this test");
      },
      publish: () => [],
    },
    relays: [RELAY],
    writeRelays: [RELAY],
    fetchListIncrementally: answer,
    ensureExtensionPermissions: async () => ({ ok: true }),
  });

  const subs = new subscriptions.constructor();
  subs.ensureSubscriptionListSubscription = () => {};
  subs.refreshActiveFeed = async () => null;
  const topics = new HashtagPreferencesService();
  relayManager.reset();
  relayManager.setEntries([{ url: RELAY, mode: "both" }], {
    allowEmpty: false,
    updateClient: false,
  });

  const use = (who) => {
    const pubkey = who?.pubkey || null;
    nostrClient.pubkey = pubkey;
    setPubkey(pubkey);
    profileCache.setActiveProfile(pubkey);
    setActiveSigner(
      who && {
        type: "test",
        pubkey,
        signEvent: async (event) => event,
        nip44Encrypt: async (_to, text) => SEAL + text,
        nip44Decrypt: async (_from, text) => {
          if (holds(who, "signer")) await gate;
          return text.slice(SEAL.length);
        },
      },
    );
  };
  const load = (who) =>
    Promise.allSettled([
      relayManager.loadRelayList(who.pubkey),
      subs.ensureLoaded(who.pubkey),
      userBlocks.loadBlocks(who.pubkey),
      topics.load(who.pubkey),
    ]);

  use(FIRST);
  void load(FIRST);
  await wait(30);
  // In the order of bitvid's own sign-out.
  use(null);
  profileCache.reset();
  userBlocks.reset();
  relayManager.reset();
  topics.reset();
  subs.reset();
  let loading = null;
  if (next) {
    use(next);
    loading = load(next);
    await wait(30);
  }
  letGo();
  await Promise.race([loading, wait(3000)]);
  await wait(60);

  const state = {
    relays: relayManager.getEntries().map((entry) => entry.url),
    friends: Array.from(subs.subscribedPubkeys),
    blocked: userBlocks.getBlockedPubkeys(),
    topics: Array.from(topics.interests),
    kept: next
      ? profileCache.getProfileData(next.pubkey, "subscriptions")
          ?.subscribedPubkeys || []
      : [],
  };
  use(null);
  subs.reset();
  topics.reset();
  userBlocks.reset();
  return state;
}

for (const heldBackBy of ["relay", "signer"]) {
  test(`signed out: nothing of the account comes back (late ${heldBackBy})`, async () => {
    const state = await change({ heldBackBy, next: null });
    assert.equal(state.relays.includes(FIRST.relay), false);
    assert.deepEqual([state.friends, state.blocked, state.topics], [[], [], []]);
  });

  test(`another account has its own lists only (late ${heldBackBy})`, async () => {
    const state = await change({ heldBackBy, next: SECOND });
    assert.deepEqual(state.relays, [SECOND.relay]);
    assert.deepEqual(state.friends, [SECOND.friend]);
    assert.deepEqual(state.blocked, [SECOND.blocked]);
    assert.deepEqual(state.topics, ["second"]);
    assert.deepEqual(state.kept, [SECOND.friend]);
  });
}

test("a private message that arrives late isn't shown to anybody else", async () => {
  let answer;
  let tellLater;
  const service = new NostrService();
  service.nostrClient = {
    relays: [RELAY],
    listDirectMessages: (_actor, options) => {
      tellLater = options.onMessage;
      return new Promise((resolve) => (answer = resolve));
    },
  };
  const message = {
    ok: true,
    event: { id: "9".repeat(64), pubkey: person(3), created_at: 5, tags: [] },
    plaintext: "only for the first",
    actorPubkey: FIRST.pubkey,
  };
  const loading = service.loadDirectMessages({
    actorPubkey: FIRST.pubkey,
    relays: [RELAY],
  });
  await wait(30);
  assert.equal(typeof answer, "function");
  service.clearDirectMessages();

  tellLater(message);
  answer([message]);
  assert.deepEqual(await loading, []);
  assert.deepEqual(service.getDirectMessages(), []);
});
