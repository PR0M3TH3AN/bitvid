// Two authors may both call a video "video1". Each has their own video, with
// their own edits, date and deletion. A relay on this machine, made-up accounts.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { WebSocket, WebSocketServer } from "ws";

globalThis.window ??= globalThis;
const doors = new Map(); // a relay's name here -> its port on this machine
globalThis.WebSocket = class extends WebSocket {
  constructor(url, ...rest) {
    super(`ws://127.0.0.1:${doors.get(new URL(url).hostname) || 9}`, ...rest);
    this.on("error", () => {});
  }
};
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
globalThis.NostrTools = window.NostrTools = library;
// An open site: nobody here is on a list. Set before the lists are loaded, which read it once.
(await import("../js/config.js")).setWhitelistMode(false);
const { NostrClient } = await import("../js/nostr/client.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);
const { registerNostrClient } = await import("../js/nostrClientRegistry.js");
const { nostrClient: usual } = await import("../js/nostrClientFacade.js");
const { convertEventToVideo } = await import("../js/nostr/index.js");
const { createNip71IngestService } = await import("../js/services/nip71IngestService.js");
const { NostrService } = await import("../js/services/nostrService.js");
const { dedupeVideos } = await import("../js/utils/videoDeduper.js");
const { applyRootTimestampToVideosMap, syncActiveVideoRootTimestamp } = await import("../js/utils/videoTimestamps.js");
const { withNewestVersions } = await import("../js/app/listAfterChange.js");
const { createFeedCoordinator } = await import("../js/app/feedCoordinator.js");
const { createWatchHistoryHydrationStage } = await import("../js/feedEngine/watchHistoryFeed.js");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters } = library;
const [ANN, BEA] = [generateSecretKey(), generateSecretKey()];
const [ANN_ID, BEA_ID] = [ANN, BEA].map((key) => getPublicKey(key));
const NOW = Math.floor(Date.now() / 1000) - 1000;
const sign = (event, key) => JSON.parse(JSON.stringify(finalizeEvent(event, key)));
const film = (key, title, { at = 0, deleted = false, name = "video1", root = name } = {}) =>
  sign({
    kind: 30078, created_at: NOW + at, tags: [["d", name], ["t", "video"]],
    content: JSON.stringify({ version: 3, title, ...(root && { videoRootId: root }), url: "https://films.example/film.mp4", mode: "live", deleted, isPrivate: false }),
  }, key);
const otherApps = (key, title, { at = 0, kind = 34235, tags = [] } = {}) =>
  sign({ kind, created_at: NOW + at, content: "", tags: [["d", "video1"], ["title", title], ["imeta", "url https://films.example/film.mp4", "m video/mp4"], ...tags] }, key);

const open = [];
const clients = [];
async function visit(...holds) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  server.on("connection", (connection) => connection.on("message", (message) => {
    const [type, id, ...filters] = JSON.parse(message);
    if (type !== "REQ") return;
    holds.filter((event) => matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
    connection.send(JSON.stringify(["EOSE", id]));
  }));
  open.push(server);
  const name = `relay-${server.address().port}.example`;
  doors.set(name, server.address().port);
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = [`wss://${name}`];
  client.saveLocalData = () => {};
  clients.push(client);
  registerNostrClient(client);
  await client.ensurePool();
  return client;
}
const list = (client) =>
  new Promise((resolve) => {
    const asked = client.subscribeVideos(() => {}, { since: 0, onEose: () => {
      asked.unsub();
      resolve(titles(client.getActiveVideos()));
    } });
  });
const titles = (videos) => videos.map(({ title }) => title).sort();

afterEach(() => {
  registerNostrClient(usual);
  localStorage.clear();
  for (const client of clients.splice(0)) {
    client.resetRelayReconnectState();
    client.pool?.close?.(client.relays);
  }
  for (const server of open.splice(0)) {
    server.clients.forEach((connection) => connection.terminate());
    server.close();
  }
});
after(() => assert.deepEqual(refused, [], "nothing left this machine"));

test("a list holds the newest version of each author's video1", async () => {
  const first = film(ANN, "Ann");
  const second = film(BEA, "Bea", { at: 10 });
  assert.deepEqual(await list(await visit(first, second)), ["Ann", "Bea"]);
  assert.deepEqual(await list(await visit(second, first)), ["Ann", "Bea"]);
  assert.deepEqual(await list(await visit(first, second, film(ANN, "Ann, edited", { at: 5 }))), ["Ann, edited", "Bea"]);
});

test("a deletion is about its author's own video", async () => {
  const [ann, bea] = [film(ANN, "Ann"), film(BEA, "Bea")];
  for (const holds of [[ann, bea, film(BEA, "Gone", { at: 20, deleted: true })], [film(BEA, "Gone", { at: 20, deleted: true }), bea, ann]]) {
    const client = await visit(...holds);
    assert.deepEqual(await list(client), ["Ann"]);
    assert.equal((await client.getEventById(ann.id)).deleted, false);
    assert.equal((await client.getEventById(bea.id)).deleted, true);
  }
});

test("a video without a number of its own keeps its edits and its deletion", async () => {
  const old = film(ANN, "Old", { name: "old", root: "" });
  const edited = film(ANN, "Old, edited", { at: 10, name: "old", root: old.id });
  const other = film(BEA, "Bea", { name: "old", root: "" });
  assert.deepEqual(await list(await visit(old, edited, other)), ["Bea", "Old, edited"]);
  const deleted = film(ANN, "Gone", { at: 20, name: "old", root: old.id, deleted: true });
  assert.deepEqual(await list(await visit(old, edited, other, deleted)), ["Bea"]);
});

test("a channel's videos: each author's own", async () => {
  const client = await visit(film(ANN, "Ann"), film(BEA, "Bea", { at: 10 }), film(BEA, "Gone", { at: 20, deleted: true }));
  const service = new NostrService();
  service.nostrClient = client;
  const ann = await service.fetchVideosByAuthors([ANN_ID]);
  await service.fetchVideosByAuthors([BEA_ID]);
  assert.deepEqual(titles(ann), ["Ann"]);
  assert.deepEqual(titles(client.getActiveVideos()), ["Ann"]);
});

test("videos of other apps: both stand", async () => {
  const client = await visit();
  let onEvent;
  client.getSubscriptionManager = () => ({ subscribe: (asked) => ((onEvent = asked.onEvent), { close() {} }) });
  const service = createNip71IngestService({ nostrClient: client, accessControl: null, onVideos() {}, flushDelayMs: 0, featureEnabled: true });
  service.start();
  onEvent(otherApps(ANN, "Ann"));
  onEvent(otherApps(BEA, "Bea", { at: 10 }));
  onEvent(otherApps(ANN, "Ann, edited", { at: 5 }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(titles(client.getActiveVideos()), ["Ann, edited", "Bea"]);
});

test("what is on the page after an edit or a deletion, and what is drawn", () => {
  const ann = convertEventToVideo(film(ANN, "Ann"));
  const bea = convertEventToVideo(film(BEA, "Bea, edited", { at: 10 }));
  assert.deepEqual(titles(dedupeVideos([ann, bea])), ["Ann", "Bea, edited"]);
  assert.deepEqual(titles(withNewestVersions([ann], { newest: [bea] })), ["Ann"]);
  const newer = convertEventToVideo(film(ANN, "Ann, edited", { at: 5 }));
  assert.deepEqual(titles(withNewestVersions([ann], { newest: [bea, newer] })), ["Ann, edited"]);

  const service = new NostrService();
  service.cacheVideos([ann]);
  service.replaceCachedVersions([bea]);
  assert.deepEqual(titles([...service.ensureVideosMap().values()]), ["Ann", "Bea, edited"]);
  service.replaceCachedVersions([newer]);
  assert.deepEqual(titles([...service.ensureVideosMap().values()]), ["Ann, edited", "Bea, edited"]);

  const { hasOlderVersion } = createFeedCoordinator({});
  assert.equal(hasOlderVersion(bea, [ann, bea]), false);
  assert.equal(hasOlderVersion(newer, [ann, newer, bea]), true);
});

test("the open video: its date and its versions are its author's", async () => {
  const start = film(BEA, "Bea", { name: "start", root: "" });
  const ann = film(ANN, "Ann", { at: 50, root: start.id });
  const client = await visit(start, ann);
  const video = await client.getEventById(ann.id);
  assert.deepEqual(titles(await client.hydrateVideoHistory(video)), ["Ann"]);
  await client.getEventById(start.id); // The same when it's known already.
  assert.deepEqual(titles(await client.hydrateVideoHistory(video)), ["Ann"]);

  const [one, two] = [film(ANN, "Ann"), film(BEA, "Bea")].map(convertEventToVideo);
  const videosMap = new Map([[one.id, one], [two.id, two]]);
  applyRootTimestampToVideosMap({ videosMap, video: two, rootId: "video1", timestamp: 5 });
  assert.deepEqual([one.rootCreatedAt, two.rootCreatedAt], [undefined, 5]);
  assert.equal(syncActiveVideoRootTimestamp({ activeVideo: one, video: two, rootId: "video1", timestamp: 5 }), false);
  assert.equal(syncActiveVideoRootTimestamp({ activeVideo: one, video: { ...one }, rootId: "video1", timestamp: 6 }), true);
});

test("a video's details from other apps are its author's", async () => {
  const about = (key, title) => otherApps(key, title, { kind: 21, tags: [["a", `30078:${ANN_ID}:video1`]] });
  const ann = film(ANN, "Ann");
  const theirs = await visit(ann, about(BEA, "Bea's words"));
  const without = await theirs.getEventById(ann.id);
  await theirs.populateNip71MetadataForVideos([without]);
  assert.notEqual(without.nip71?.title, "Bea's words");
  const own = await visit(ann, about(BEA, "Bea's words"), about(ANN, "Ann's words"));
  const video = await own.getEventById(ann.id);
  await own.populateNip71MetadataForVideos([video]);
  assert.equal(video.nip71.title, "Ann's words");
});

test("the watch history finds the video of the author it names", async () => {
  const { pool, relays } = await visit(film(ANN, "Ann"), film(BEA, "Bea", { at: 10 }));
  const before = { pool: usual.pool, relays: usual.relays, readRelays: usual.readRelays };
  Object.assign(usual, { pool, relays, readRelays: relays }); // The history asks through the page's own client.
  const items = [ANN_ID, BEA_ID].map((author) => ({ pointer: { type: "a", value: `30078:${author}:video1` }, metadata: {} }));
  const found = await createWatchHistoryHydrationStage()(items, {});
  Object.assign(usual, before);
  assert.deepEqual(found.map(({ video }) => video?.title), ["Ann", "Bea"]);
});

test("what an earlier version kept isn't read, and goes", async () => {
  const video = { ...convertEventToVideo(film(ANN, "Ann")), deleted: true };
  localStorage.setItem("bitvid:eventsCache:v1", JSON.stringify({ version: 1, savedAt: Date.now(), events: { [video.id]: video }, tombstones: [["ROOT:video1", NOW]] }));
  const removed = [];
  globalThis.indexedDB = { deleteDatabase: (name) => removed.push(name), open: () => { throw new Error("none here"); } };
  try {
    const client = new NostrClient();
    assert.equal(await client.restoreLocalData(), false);
    assert.equal(client.tombstones.size, 0);
    assert.equal(localStorage.getItem("bitvid:eventsCache:v1"), null);
    assert.deepEqual(removed, ["bitvid-events-cache", "bitvid-events-cache-2"]);
  } finally {
    delete globalThis.indexedDB;
  }
});
