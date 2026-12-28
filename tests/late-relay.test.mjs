// The first list on a slow connection: the waiting picture first, the videos as
// soon as a relay is there, and "can't connect" only when that is so. The page's
// own Nostr library talks to a relay on this machine; no other address is tried.
import "./test-helpers/setup-localstorage.mjs";
import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { JSDOM } from "jsdom";
import { WebSocket, WebSocketServer } from "ws";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM('<!doctype html><div id="list"></div>', { url: "http://localhost/", pretendToBeVisual: true });
for (const name of ["document", "HTMLElement", "Event", "CustomEvent", "Node"]) globalThis[name] = window[name];
globalThis.WebSocket = class extends WebSocket {
  constructor(url, ...rest) {
    super(url.startsWith("ws://127.0.0.1:") ? url : "ws://127.0.0.1:9", ...rest);
    this.on("error", () => {});
  }
};
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
globalThis.NostrTools = window.NostrTools = library;
const { NostrClient } = await import("../js/nostr/client.js");
// In Node the client would take the npm copy, which opens connections differently.
(await import("./test-helpers/one-library.mjs")).useOnly(library);
const { NostrService } = await import("../js/services/nostrService.js");
const { createFeedCoordinator } = await import("../js/app/feedCoordinator.js");
const { VideoListView } = await import("../js/ui/views/VideoListView.js");
const { getSidebarLoadingMarkup } = await import("../js/sidebarLoading.js");

const FILM = "Late film";
const film = library.finalizeEvent({
  kind: 30078,
  created_at: Math.floor(Date.now() / 1000) - 60,
  tags: [["t", "video"], ["d", "one"]],
  content: JSON.stringify({ version: 3, videoRootId: "one", title: FILM, url: "https://films.example/one.mp4", mode: "live", deleted: false, isPrivate: false }),
}, library.generateSecretKey());

let open; // (letIn, refuse) => void, for each connection
const relays = new WebSocketServer({ noServer: true });
const server = createServer().on("upgrade", (request, socket, head) => {
  socket.on("error", () => {});
  const letIn = () => relays.handleUpgrade(request, socket, head, (connection) =>
    connection.on("message", (message) => {
      const [type, id, ...filters] = JSON.parse(message);
      if (type !== "REQ") return;
      if (filters.some((filter) => filter.kinds?.includes(30078))) connection.send(JSON.stringify(["EVENT", id, film]));
      connection.send(JSON.stringify(["EOSE", id]));
    }));
  open(letIn, () => socket.destroy());
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const RELAY = `ws://127.0.0.1:${server.address().port}`;
let current;
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 600)); // the question about deletions, on the same connection
  current?.service.clearVideoSubscription();
  current?.client.resetRelayReconnectState();
  current?.client.pool?.close?.([RELAY]);
  current = null;
  localStorage.clear();
});
after(() => {
  relays.clients.forEach((connection) => connection.terminate());
  server.closeAllConnections();
  server.close();
});

const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
function page() {
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = [RELAY];
  Object.assign(client, { restoreLocalData: async () => {}, saveLocalData() {}, populateNip71MetadataForVideos: async () => {}, scheduleStoredRemoteSignerRestore() {} });
  const service = new NostrService({ logger: () => {} });
  Object.assign(service, { nostrClient: client, accessControl: { canAccess: () => true }, ensureAccessControlReady: async () => {} });
  const list = window.document.getElementById("list");
  list.innerHTML = "";
  const view = new VideoListView({
    document: window.document,
    utils: { dedupeVideos: (videos) => [...videos] },
    renderers: { getLoadingMarkup: (message) => getSidebarLoadingMarkup(message) },
  });
  view.mount(list);
  const app = Object.assign(
    Object.create(createFeedCoordinator({ devLogger: quiet, userLogger: quiet, nostrClient: client, getSidebarLoadingMarkup })),
    {
      nostrService: service, videoListView: view, mountVideoListView: () => list, isAuthorBlocked: () => false,
      checkRelayHealthWarning() {}, setFeedTelemetryContext() {}, emitFeedImpressions() {}, updateModalSimilarContent() {},
      decorateVideoModeration: (video) => video, decorateVideoCreatorIdentity: (video) => video, videosMap: new Map(),
    },
  );
  // Everything the list has said, in order.
  const said = [];
  const note = () => {
    const text = list.textContent;
    const now = /Late film/.test(text) ? "film" : /can't connect/.test(text) ? "no connection" : /No public videos/.test(text) ? "no videos" : /Fetching/.test(text) ? "waiting" : "";
    if (now && now !== said.at(-1)) said.push(now);
  };
  new window.MutationObserver(note).observe(list, { childList: true, subtree: true });
  current = { app, client, service, said };
  return current;
}
const start = async ({ app, client }) => {
  app.videoListView.showLoading("Fetching recent videos…");
  await client.init();
  await app.loadFeedVideos("recent");
};
const until = async (check, ms) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
};

for (const seconds of [5.5, 11]) {
  test(`a relay that connects after ${seconds} seconds: waiting, then the videos, nothing in between`, async () => {
    let connections = 0;
    open = (letIn) => {
      connections += 1;
      setTimeout(letIn, seconds * 1000);
    };
    const visit = page();
    await start(visit);
    await until(() => visit.said.includes("film"), 20000);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(visit.said, ["waiting", "film"]);
    assert.equal(connections, 1, "the question about deletions takes the same connection");
  });
}

test("a relay that refuses at first: the sentence, then the videos without a reload", async () => {
  const begin = Date.now();
  open = (letIn, refuse) => (Date.now() - begin < 1000 ? refuse() : letIn());
  const visit = page();
  await start(visit);
  await until(() => visit.said.includes("film"), 15000);
  assert.deepEqual(visit.said, ["waiting", "no connection", "film"]);
});

test("a relay that never opens: waiting for fifteen seconds, then the sentence", async () => {
  open = () => {};
  const visit = page();
  await start(visit);
  const begin = Date.now();
  await until(() => visit.said.length > 1, 20000);
  assert.deepEqual(visit.said, ["waiting", "no connection"]);
  assert.ok(Date.now() - begin > 13000);
});

test("a relay that never opens holds a question no longer than before", async () => {
  open = () => {};
  const { client } = page();
  const pool = await client.ensurePool();
  const begin = Date.now();
  await assert.rejects(pool.ensureRelay(RELAY), /timed out/);
  assert.ok(Date.now() - begin < 5000);
});

test("an empty playlist is not left waiting, and the first list does not replace it", async () => {
  const visit = page();
  const notification = { answered: false };
  visit.service.videoFeedNotification = notification;
  assert.equal(visit.service.isWaitingForRelays(), true);
  await visit.app.renderVideoList({ videos: [], metadata: { emptyStateMessage: "None of this playlist's videos could be loaded." } });
  assert.equal(visit.said.includes("waiting"), false);
  assert.doesNotMatch(visit.app.videoListView.container.textContent, /Fetching/);
  assert.equal(visit.app.latestListIsEmpty, false);
});

test("every page here used the page's own library", async () => {
  const { libraryInUse } = await import("./test-helpers/one-library.mjs");
  assert.equal(libraryInUse(), library);
});
