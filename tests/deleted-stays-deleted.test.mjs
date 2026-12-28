// A deleted video stays deleted, whichever relay still holds an older version.
// Relays on this machine, made-up accounts.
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
const { NostrClient } = await import("../js/nostr/client.js");
const { convertEventToVideo } = await import("../js/nostr/index.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);
const { registerNostrClient } = await import("../js/nostrClientRegistry.js");
const { nostrClient: usual } = await import("../js/nostrClientFacade.js");
const { NostrService } = await import("../js/services/nostrService.js");
const { buildRevertVideoPayload } = await import("../js/nostr/publishHelpers.js");
const { DELETED_MESSAGE, askAboutDeletions, wasDeleted } = await import("../js/nostr/deletions.js");
const { createPlaybackCoordinator } = await import("../js/app/playbackCoordinator.js");
const { keepSendingDeletions, sendDeletion } = await import("../js/nostr/sendDeletion.js");
const { describeDeletion, describeLateAnswer } = await import("../js/app/deletionWords.js");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters } = library;
const [ANN, BEA] = [generateSecretKey(), generateSecretKey()];
const ANN_ID = getPublicKey(ANN);
const NOW = Math.floor(Date.now() / 1000) - 1000;
const sign = (event, key = ANN) => JSON.parse(JSON.stringify(finalizeEvent(event, key)));
const film = (title, { at = 0, key = ANN, name = "video1", root = name } = {}) =>
  sign({
    kind: 30078, created_at: NOW + at, tags: [["d", name], ["t", "video"]],
    content: JSON.stringify({ version: 3, title, ...(root && { videoRootId: root }), url: "https://films.example/film.mp4", mode: "live", deleted: false, isPrivate: false }),
  }, key);
// The entry bitvid itself sends when a video is deleted.
const deletion = (video, key = ANN) => {
  const event = buildRevertVideoPayload({ baseEvent: video, pubkey: getPublicKey(key), existingD: "video1", stableDTag: "video1" });
  return sign({ ...event, created_at: video.created_at + 10 }, key);
};
const bare = (at, key = ANN) =>
  sign({ kind: 30078, created_at: NOW + at, tags: [["d", "video1"], ["t", "video"]], content: '{"videoRootId":"video1","deleted":true}' }, key);
const request = (video, key = ANN, tags = [["e", video.id], ["a", `30078:${video.pubkey}:video1`]]) =>
  sign({ kind: 5, created_at: video.created_at + 10, content: "", tags }, key);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (isTrue) => { for (let i = 0; i < 60 && !isTrue(); i += 1) await wait(50); };
const open = [];
const clients = [];
/** @param {{ delay?: number, says?: "yes"|"no"|"nothing" }} manner */
async function relay(holds, { delay = 0, says = "yes" } = {}) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `wss://relay-${server.address().port}.example`;
  doors.set(new URL(url).hostname, server.address().port);
  const door = { url, holds: [...holds], says, asked: [] };
  server.on("connection", (connection) => connection.on("message", async (message) => {
    const [type, id, ...filters] = JSON.parse(message);
    if (type === "EVENT" && door.says !== "nothing") {
      const isTaken = door.says === "yes";
      if (isTaken) door.holds = [id, ...door.holds.filter((event) => id.kind !== 30078 || event.kind !== 30078)];
      connection.send(JSON.stringify(["OK", id.id, isTaken, isTaken ? "" : "blocked: not here"]));
    }
    if (type !== "REQ" || door.says === "nothing") return;
    door.asked.push(filters);
    await wait(delay);
    door.holds.filter((event) => matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
    connection.send(JSON.stringify(["EOSE", id]));
  }));
  open.push(server);
  return door;
}
async function visit(...relays) {
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = relays.map(({ url }) => url);
  client.saveLocalData = () => {};
  clients.push(client);
  registerNostrClient(client);
  await client.ensurePool();
  return client;
}
const titles = (videos) => videos.map(({ title }) => title).sort();
const list = (client) =>
  new Promise((resolve) => {
    const asked = client.subscribeVideos(() => {}, { since: 0, onEose: () => {
      asked.unsub();
      resolve(titles(client.getActiveVideos()));
    } });
  });
const opened = async (client, link) => {
  const said = [];
  window.location = { search: `?v=${link}`, href: "https://bitvid.example/", hash: "" };
  const service = new NostrService();
  service.nostrClient = client;
  service.ensureVideosMap().clear(); // every visit here is a new page
  const app = {
    ...createPlaybackCoordinator({ nostrClient: client, devLogger: console, userLogger: console }),
    videosMap: new Map(), blacklistedEventIds: new Set(), setLastModalTrigger() {},
    getOldEventById: (id) => service.getOldEventById(id),
    showError: (text) => said.push(text),
  };
  app.playVideoByEventId = (id) => said.push(`plays ${id}`);
  app.checkUrlParams();
  await until(() => said.length);
  return said;
};
const nevent = (video, more = {}) => library.nip19.neventEncode({ id: video.id, ...more });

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

test("one relay has the video, another one its deletion: it isn't in the list", async () => {
  const video = film("Ann");
  const other = film("Bea", { key: BEA });
  for (const gone of [deletion(video), bare(10), request(video)]) {
    for (const [first, second] of [[0, 80], [80, 0]]) {
      const client = await visit(await relay([video, other], { delay: first }), await relay([gone], { delay: second }));
      await list(client);
      await until(() => client.getActiveVideos().length === 1);
      assert.deepEqual(titles(client.getActiveVideos()), ["Bea"], `kind ${gone.kind}, ${first ? "deletion" : "video"} first`);
    }
  }
});

test("only a deletion with a right signature from the video's author counts", async () => {
  const video = film("Ann");
  const changed = { ...bare(10), content: '{"videoRootId":"video1","deleted":true,"title":"x"}' };
  const written = { ...film("Ann", { at: 10 }), content: '{"videoRootId":"video1","\\u0064eleted":true}' };
  for (const wrong of [changed, written, bare(10, BEA), request(video, BEA), { ...request(video), created_at: NOW + 99 }]) {
    const client = await visit(await relay([video]), await relay([wrong]));
    await list(client);
    await wait(700);
    assert.deepEqual(titles(client.getActiveVideos()), ["Ann"]);
  }
});

test("only a video's own entry or a request deletes it, also when asked for by id", async () => {
  const video = film("Ann");
  for (const kind of [1, 21, 34235, "30078", undefined]) {
    const other = { ...bare(10), id: "e".repeat(64), kind };
    const client = await visit(await relay([video, other]));
    await list(client);
    assert.notEqual((await client.getEventById(other.id))?.deleted, true, `kind ${kind}`);
    client._processAndCacheEvent(other);
    assert.deepEqual([...client.tombstones], []);
    assert.deepEqual(titles(client.getActiveVideos()), ["Ann"]);
  }
});

test("a newer version after the deletion counts again", async () => {
  const video = film("Ann");
  const client = await visit(await relay([video, film("Ann again", { at: 20 })]), await relay([deletion(video), request(video)]));
  await list(client);
  await wait(700);
  assert.deepEqual(titles(client.getActiveVideos()), ["Ann again"]);
});

test("a video without a number of its own stays deleted too", async () => {
  const video = film("Old", { root: "" });
  const client = await visit(await relay([video]), await relay([deletion(video)]));
  await list(client);
  assert.deepEqual(titles(client.getActiveVideos()), []);
});

test("what the page kept from before, and what is open, goes when a deletion comes", async () => {
  const video = film("Ann");
  const client = await visit(await relay([]), await relay([deletion(video)]));
  const kept = client.ingestLocalVideoEvent(video);
  client.rawEvents.clear(); // as after the page was opened again
  const service = new NostrService();
  service.nostrClient = client;
  const left = new Promise((resolve) => (client.onVideosGone = resolve));
  service.cacheVideos([kept]);
  assert.deepEqual((await left).map(({ id }) => id), [video.id]);
  assert.equal(service.isVideoUnavailable({ ...kept, deleted: false }), true);
  assert.deepEqual(client.getActiveVideos(), []);
});

test("each video is asked about once a visit", async () => {
  const video = film("Ann");
  const door = await relay([video]);
  const client = await visit(door);
  const kept = client.ingestLocalVideoEvent(video);
  askAboutDeletions(client, [kept]);
  askAboutDeletions(client, [kept, { ...kept, id: "f".repeat(64), foreign: true }]);
  await wait(700);
  askAboutDeletions(client, [kept]);
  await wait(700);
  assert.equal(door.asked.flat().filter(({ kinds }) => kinds[0] === 5).length, 2, "one by address, one by id");
});

test("a link to a deleted video says that its author deleted it", async () => {
  const video = film("Ann");
  assert.equal(DELETED_MESSAGE, "This video was deleted by its author.");
  const both = async (gone) => visit(await relay([video]), await relay([gone]));
  assert.deepEqual(await opened(await both(deletion(video)), nevent(video)), [DELETED_MESSAGE]);
  assert.deepEqual(await opened(await both(request(video)), nevent(video)), [DELETED_MESSAGE]);
  // No relay has it any more: the link's author can still tell.
  const nowhere = async () => visit(await relay([request(video)]));
  assert.deepEqual(await opened(await nowhere(), nevent(video, { author: ANN_ID })), [DELETED_MESSAGE]);
  assert.deepEqual(await opened(await nowhere(), nevent(video)), ["No matching video found for that link."]);
  assert.equal(await wasDeleted(await visit(await relay([request(video, BEA)])), video.id, ANN_ID), false);
  assert.deepEqual(await opened(await visit(await relay([video])), nevent(video)), [`plays ${video.id}`]);
});

test("deleting: each place answers for itself, and the silent one is asked again", async (t) => {
  const video = film("Ann");
  const [yes, silent, no, never] = [
    await relay([video]), await relay([video], { says: "nothing" }), await relay([video], { says: "no" }), await relay([], { says: "no" }),
  ];
  const client = await visit(yes, silent, no, never);
  const events = [deletion(video), request(video)];
  const places = await sendDeletion({ pool: client.pool, relays: client.relays, events, ids: [video.id] });
  assert.deepEqual(places.map(({ state }) => state), ["gone", "waiting", "refused", "gone"]);
  assert.deepEqual(places.map(({ isTaken }) => isTaken), [true, false, false, false], "never having had it isn't taking it");
  const kept = () => JSON.parse(localStorage.getItem("bitvid:deletionsWaiting:v1") || "[]");
  assert.deepEqual(kept().map(({ url }) => url), [silent.url]);

  silent.says = "yes";
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const answered = new Promise((resolve) => {
    const sending = keepSendingDeletions(async () => client.pool, (late) => { sending.stop(); resolve(late); });
  });
  t.mock.timers.tick(15_000);
  t.mock.timers.reset();
  assert.deepEqual(await answered, { refused: [no.url], pubkey: ANN_ID }, "the earlier refusal is still named");
  assert.deepEqual(kept(), []);
  assert.deepEqual(silent.holds.map(({ kind }) => kind).sort(), [30078, 5]);
  assert.equal(silent.holds.some(({ id }) => id === video.id), false);
});

test("deleting: one refuses at once and the others are silent: it isn't over", async (t) => {
  const video = film("Ann");
  const [no, silent, mute] = [
    await relay([video], { says: "no" }), await relay([video], { says: "nothing" }), await relay([video], { says: "nothing" }),
  ];
  const client = await visit(no, silent, mute);
  client.ensureActiveSignerForPubkey = async () => {};
  client.signerManager.resolveActiveSigner = () => ({ type: "nsec", signEvent: async (event) => sign(event) });
  client._hydrateHistoryForDelete = async () => {};
  const own = convertEventToVideo(video);
  client.allEvents.set(own.id, own);
  client.activeMap.set("ROOT:video1", own);
  const later = globalThis.setTimeout; // The long waits for an answer, shortened.
  t.mock.method(globalThis, "setTimeout", (run, ms, ...rest) => later(run, ms > 4000 ? ms / 10 : ms, ...rest));

  const { places, confirmed } = await client.deleteAllVersions("video1", ANN_ID, { confirm: false, video: own });
  assert.deepEqual(places.map(({ state }) => state), ["refused", "waiting", "waiting"]);
  assert.equal(confirmed, false, "so no file is removed");
  assert.deepEqual(titles(client.getActiveVideos()), ["Ann"], "everybody still sees it, the author too");
  assert.match(describeDeletion(places), /^Not deleted yet\. No answer so far from: .*bitvid tries again by itself.* 1 refused: /);
  const kept = JSON.parse(localStorage.getItem("bitvid:deletionsWaiting:v1"));
  assert.deepEqual(kept.map(({ url, refused: said }) => [url, said]), [[silent.url, [no.url]], [mute.url, [no.url]]]);
});

test("deleting: a relay that keeps an older version nobody knew of hasn't deleted it", async () => {
  const video = film("Ann");
  const [older, newer] = [film("Older", { at: -50 }), film("Newer", { at: 50 })];
  const [keeps, later] = [await relay([older], { says: "no" }), await relay([newer], { says: "no" })];
  const client = await visit(keeps, later);
  for (const events of [[deletion(video)], [request(video)]]) {
    const places = await sendDeletion({ pool: client.pool, relays: client.relays, events, ids: [video.id] });
    assert.deepEqual(places.map(({ state }) => state), ["refused", "gone"], `kind ${events[0].kind}`);
  }
});

test("deleting: a relay that already holds the deletion has taken it", async () => {
  const video = film("Ann");
  const gone = deletion(video);
  const client = await visit(await relay([gone], { says: "no" }));
  const [place] = await sendDeletion({ pool: client.pool, relays: client.relays, events: [gone, request(video)], ids: [video.id] });
  assert.deepEqual([place.state, place.isTaken], ["gone", true]);
});

test("the words after a deletion name the places that are missing", () => {
  const place = (state, isTaken) => (name) => ({ url: `wss://${name}.example/`, state, isTaken });
  const [gone, without, waiting, refusal] = [place("gone", true), place("gone", false), place("waiting", false), place("refused", false)];
  const again = "bitvid tries again by itself while it's open.";
  for (const [places, words] of [
    [[gone("a"), gone("b")], "Your video is deleted."],
    [[gone("a"), without("b")], "Your video is deleted."],
    [[gone("a"), gone("b"), waiting("c")], `Nearly deleted. One place hasn't answered yet: c.example. ${again}`],
    [[gone("a"), waiting("b"), waiting("c")], `Deleted in 1 of 3 places. No answer so far from: b.example, c.example. ${again}`],
    [[gone("a"), refusal("b"), refusal("c")], "Deleted in 1 of 3 places. 2 refused: b.example, c.example. Your video may stay up there."],
    [[gone("a"), waiting("b"), refusal("c")], `Deleted in 1 of 3 places. No answer so far from: b.example. ${again} 1 refused: c.example. Your video may stay up there.`],
    [[without("a"), waiting("b")], `Not deleted yet. No answer so far from: b.example. ${again}`],
    [[refusal("a")], "Not deleted. 1 refused: a.example. Your video may stay up there."],
    [[], "Not deleted."],
  ]) {
    assert.equal(describeDeletion(places), words);
  }
  assert.equal(describeLateAnswer({ refused: [] }), "The last place has answered too: your video is deleted.");
  assert.equal(
    describeLateAnswer({ refused: ["wss://b.example/"] }),
    "The last place has answered too. 1 refused: b.example. Your deleted video may stay up there.",
  );
});
