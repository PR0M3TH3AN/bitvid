// A shared link must open the same videos the front page shows: bitvid's own
// notes (kind 30078, JSON) and videos from other Nostr apps (NIP-71, tags).
// Relays are replaced; the reader, the client and the coordinator are real.

import assert from "node:assert/strict";
import test from "node:test";
import "./test-helpers/setup-localstorage.mjs";
import { NostrClient } from "../js/nostr/client.js";
import { createPlaybackCoordinator } from "../js/app/playbackCoordinator.js";

if (!globalThis.WebSocket) {
  globalThis.WebSocket = class {};
}

const PUBKEY = "b".repeat(64);
const idOf = (n) => String(n).repeat(64).slice(0, 64);

const ownEvent = (id = idOf(1)) => ({
  id,
  pubkey: PUBKEY,
  kind: 30078,
  created_at: 1_760_000_000,
  tags: [["d", "own-1"], ["t", "video"]],
  content: JSON.stringify({
    version: 3,
    title: "Put up through bitvid",
    url: "https://example.com/own.mp4",
    videoRootId: "own-1",
  }),
});

const otherAppEvent = (id = idOf(2), kind = 21, extraTags = []) => ({
  id,
  pubkey: PUBKEY,
  kind,
  created_at: 1_760_000_000,
  tags: [
    ["title", "From another app"],
    ["imeta", "url https://example.com/other.mp4", "m video/mp4"],
    ...(kind > 30000 ? [["d", `other-${kind}`]] : []),
    ...extraTags,
  ],
  content: "Its description",
});

function clientWith(events) {
  const relay = new Map(events.map((event) => [event.id, event]));
  const client = new NostrClient();
  client.isInitialized = true;
  client.relays = ["wss://relay.example.com"];
  client.pool = {
    get: async (_relays, filter) => relay.get(filter.ids[0]) || null,
    list: async () => [],
  };
  return { client, relay };
}

test("a video put up through bitvid is found by its id", async () => {
  const { client } = clientWith([ownEvent()]);
  const video = await client.getEventById(idOf(1));
  assert.equal(video.title, "Put up through bitvid");
  assert.equal(video.pubkey, PUBKEY);
});

for (const kind of [21, 22, 34235, 34236]) {
  test(`a video from another app (kind ${kind}) is found by its id`, async () => {
    const { client } = clientWith([otherAppEvent(idOf(2), kind)]);
    const video = await client.getEventById(idOf(2));
    assert.equal(video?.title, "From another app");
    assert.equal(video.url, "https://example.com/other.mp4");
    assert.equal(video.pubkey, PUBKEY);
  });
}

test("an unreadable answer is not kept, so the next try can succeed", async () => {
  const { client, relay } = clientWith([
    { ...ownEvent(), content: "not a video" },
  ]);
  assert.equal(await client.getEventById(idOf(1)), null);
  assert.equal(client.allEvents.has(idOf(1)), false);
  assert.equal(client.dirtyEventIds.has(idOf(1)), false);

  const raw = await client.getEventById(idOf(1), { includeRaw: true });
  assert.equal(raw.video, null);
  assert.equal(raw.rawEvent.id, idOf(1));

  relay.set(idOf(1), ownEvent());
  assert.equal(
    (await client.getEventById(idOf(1))).title,
    "Put up through bitvid",
  );
});

test("empty answers stored by an earlier version are dropped on load", () => {
  const { client } = clientWith([]);
  const good = { id: idOf(3), title: "Kept", url: "https://example.com/k.mp4", pubkey: PUBKEY, videoRootId: "k", created_at: 1 };
  client.persistenceManager.applyCachedPayload(
    {
      version: 1,
      savedAt: Date.now(),
      events: { [idOf(1)]: { id: idOf(1), invalid: true, reason: "x" }, [idOf(3)]: good },
      tombstones: [],
    },
    "test",
  );
  assert.equal(client.allEvents.has(idOf(1)), false);
  assert.equal(client.allEvents.get(idOf(3))?.title, "Kept");
});

// --- what the person is told ----------------------------------------------

const NOT_LOADED = "This video couldn't be loaded. Try again.";
const NOT_ALLOWED = "This content has been removed or is not allowed.";

function appWith({
  found = null,
  known = null,
  inMap = null,
  blocked = false,
  viewer = "",
  lookup,
} = {}) {
  const errors = [];
  const reached = [];
  const nostrClient = {
    pubkey: viewer,
    allEvents: new Map(known ? [[known.id, known]] : []),
  };
  const coordinator = createPlaybackCoordinator({
    devLogger: { log() {}, warn() {}, error() {} },
    userLogger: { log() {}, warn() {}, error() {} },
    nostrClient,
    accessControl: {
      waitForReady: async () => {},
      canAccess: () => !blocked,
      isBlacklisted: () => blocked,
      whitelistMode: () => false,
    },
    safeDecodeMagnet: (value) => value,
    isValidMagnetUri: () => false,
  });
  const app = {
    ...coordinator,
    blacklistedEventIds: new Set(),
    videosMap: new Map(inMap ? [[inMap.id, inMap]] : []),
    setLastModalTrigger() {},
    getOldEventById: lookup || (async () => found),
    safeEncodeNpub: (value) => value,
    playVideoWithoutEvent: () => reached.push("without-event"),
    // The first step after every gate; stopping here keeps the test off the UI.
    decorateVideoModeration: () => {
      reached.push("opened");
      throw new Error("stop");
    },
    showError: (message) => errors.push(message),
  };
  return { app, errors, reached };
}

test("a video that couldn't be found is not called forbidden", async () => {
  const { app, errors } = appWith();
  await app.playVideoByEventId(idOf(1));
  assert.deepEqual(errors, [NOT_LOADED]);
});

test("an unreadable video is not called forbidden", async () => {
  const { app, errors } = appWith({ found: { id: idOf(1), invalid: true } });
  await app.playVideoByEventId(idOf(1));
  assert.deepEqual(errors, [NOT_LOADED]);
});

test("a readable video opens", async () => {
  const video = { id: idOf(1), pubkey: PUBKEY, title: "T" };
  const { app, reached, errors } = appWith({ found: video });
  await assert.rejects(app.playVideoByEventId(idOf(1)), /stop/);
  assert.deepEqual(reached, ["opened"]);
  assert.deepEqual(errors, []);
});

test("a blocked creator's video stays held back and says so", async () => {
  const video = { id: idOf(1), pubkey: PUBKEY, title: "T" };
  const { app, reached, errors } = appWith({ found: video, blocked: true });
  await app.playVideoByEventId(idOf(1));
  assert.deepEqual(reached, []);
  assert.deepEqual(errors, [NOT_ALLOWED]);
});

test("an adult video stays held back however it is reached", async () => {
  const adult = { id: idOf(1), pubkey: PUBKEY, title: "T", isNsfw: true };
  const hint = { url: "https://example.com/v.mp4" };
  for (const options of [{ known: adult }, { inMap: adult }, { found: adult }]) {
    const { app, reached, errors } = appWith(options);
    await app.playVideoByEventId(idOf(1), hint);
    assert.deepEqual(reached, []);
    assert.deepEqual(errors, [NOT_ALLOWED]);
  }
});

test("creators can open their own adult video", async () => {
  const adult = { id: idOf(1), pubkey: PUBKEY, title: "T", isNsfw: true };
  const { app, reached } = appWith({ found: adult, viewer: PUBKEY });
  await assert.rejects(app.playVideoByEventId(idOf(1)), /stop/);
  assert.deepEqual(reached, ["opened"]);
});

async function openLink(options) {
  const { app, errors } = appWith(options);
  const before = globalThis.window;
  globalThis.window = {
    location: { search: "?v=nevent1x" },
    NostrTools: {
      nip19: { decode: () => ({ type: "nevent", data: { id: idOf(1) } }) },
    },
  };
  try {
    app.checkUrlParams();
    await new Promise((resolve) => setTimeout(resolve, 5));
  } finally {
    globalThis.window = before;
  }
  return errors;
}

test("a link says the same as a card", async () => {
  assert.deepEqual(await openLink({}), [NOT_LOADED]);
  assert.deepEqual(
    await openLink({
      lookup: async () => {
        throw new Error("no relay answered");
      },
    }),
    [NOT_LOADED],
  );
  assert.deepEqual(
    await openLink({
      known: { id: idOf(1), pubkey: PUBKEY, isNsfw: true },
    }),
    [NOT_ALLOWED],
  );
});
