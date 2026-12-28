// The list of videos fills, also when the site's own lists come after it began:
// a first visit on a slow network. The load that began first still waits for
// them while the page, told that they changed, already loads again. Relays on
// this machine answer in that order, and the videos last.
import { refused } from "./test-helpers/only-this-machine.mjs";
import { ADMIN_KEY } from "./test-helpers/made-up-admin.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { JSDOM } from "jsdom";
import { WebSocket, WebSocketServer } from "ws";

const { window } = new JSDOM('<!doctype html><div id="list"></div>', { url: "http://localhost/", pretendToBeVisual: true });
for (const name of ["document", "HTMLElement", "Event", "CustomEvent", "Node"]) globalThis[name] = window[name];
const doors = new Map(); // a relay's name here -> its port on this machine
globalThis.WebSocket = class extends WebSocket {
  constructor(url, ...rest) {
    super(`ws://127.0.0.1:${doors.get(new URL(url).hostname) || 9}`, ...rest);
    this.on("error", () => {});
  }
};
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
globalThis.NostrTools = globalThis.window.NostrTools = library;
const { nostrClient } = await import("../js/nostrClientFacade.js");
const { NostrClient } = await import("../js/nostr/client.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);
const { registerNostrClient } = await import("../js/nostrClientRegistry.js");
const { NostrService } = await import("../js/services/nostrService.js");
const { Application } = await import("../js/app.js");
const { accessControl } = await import("../js/accessControl.js");
const { createFeedCoordinator } = await import("../js/app/feedCoordinator.js");
const { VideoListView } = await import("../js/ui/views/VideoListView.js");
const { getSidebarLoadingMarkup } = await import("../js/sidebarLoading.js");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters } = library;
const NOW = Math.floor(Date.now() / 1000);
const [APPROVED, OTHER] = [generateSecretKey(), generateSecretKey()];
const film = (title, key, created_at = NOW - 60) => finalizeEvent({
  kind: 30078, created_at, tags: [["t", "video"], ["d", title]],
  content: JSON.stringify({ version: 3, videoRootId: title, title, url: `https://films.example/${title}.mp4`, mode: "live", deleted: false, isPrivate: false }),
}, key);
const adminList = (name, keys) => finalizeEvent({
  kind: 30000, created_at: NOW - 1000, content: "",
  tags: [["d", `bitvid:admin:${name}`], ...keys.map((key) => ["p", getPublicKey(key)])],
}, ADMIN_KEY);

const running = [];
/** Connects after `opens` ms; answers a question about videos after `films` ms, any other at once. */
async function relay({ opens = 0, films = 0, holds = [] }) {
  const sockets = new WebSocketServer({ noServer: true });
  const asked = [];
  const server = createServer().on("upgrade", (request, socket, head) => {
    socket.on("error", () => {});
    setTimeout(() => sockets.handleUpgrade(request, socket, head, (connection) =>
      connection.on("message", (message) => {
        const [type, id, ...filters] = JSON.parse(message);
        if (type !== "REQ") return;
        const aboutFilms = filters.some(({ kinds }) => kinds?.includes(30078));
        if (aboutFilms) asked.push((event) => matchFilters(filters, event) && connection.send(JSON.stringify(["EVENT", id, event])));
        setTimeout(() => {
          holds.filter((event) => matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
          connection.send(JSON.stringify(["EOSE", id]));
        }, aboutFilms ? films : 0);
      })), opens);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const name = `relay-${doors.size + 1}.example`;
  doors.set(name, server.address().port);
  running.push(() => {
    sockets.clients.forEach((connection) => connection.terminate());
    server.closeAllConnections();
    server.close();
  });
  return { url: `wss://${name}`, publish: (event) => asked.forEach((send) => send(event)) };
}

const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
async function firstVisit(...relays) {
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = relays.map(({ url }) => url);
  Object.assign(client, { restoreLocalData: async () => {}, saveLocalData() {}, populateNip71MetadataForVideos: async () => {}, scheduleStoredRemoteSignerRestore() {} });
  registerNostrClient(client);
  void client.init();
  await client.poolReady;
  const lists = new accessControl.constructor();
  const service = new NostrService({ logger: () => {} });
  Object.assign(service, { nostrClient: client, accessControl: lists });
  service.resetVideosCache();
  service.clearVideoSubscription();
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
      feedTelemetryState: { activeFeed: "", feeds: new Map() },
      checkRelayHealthWarning() {}, emitFeedImpressions() {}, updateModalSimilarContent() {},
      decorateVideoModeration: (video) => video, decorateVideoCreatorIdentity: (video) => video, videosMap: new Map(),
      refreshAllVideoGrids: Application.prototype.refreshAllVideoGrids,
    },
  );
  // As the page does once its lists may begin, five seconds after the start at the latest.
  lists.onWhitelistChange(() => app.refreshAllVideoGrids({ reason: "admin-whitelist-change", forceMainReload: true }));
  running.push(() => {
    service.clearVideoSubscription();
    client.resetRelayReconnectState();
    client.pool?.close?.(client.relays);
  });
  return { app, lists, list };
}
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 600)); // the question about deletions, on the same connection
  for (const end of running.splice(0).reverse()) end();
  registerNostrClient(nostrClient);
  localStorage.clear();
});
const until = async (check, ms) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
};

const APPROVED_LIST = adminList("whitelist", [APPROVED]);
for (const [feed, load] of [["trending", "loadTrendingVideos"], ["most-zapped", "loadMostZappedVideos"], ["recent", "loadVideos"]]) {
  for (const [what, holds] of [
    ["both lists", [APPROVED_LIST, adminList("blacklist", [])]],
    ["only the approved list", [APPROVED_LIST]],
  ]) {
    test(`${feed}: ${what} come after the list of videos began, and it fills`, async () => {
      const videos = await relay({ films: 500, holds: [film("Shown", APPROVED), film("Never", OTHER)] });
      const { app, lists, list } = await firstVisit(videos, await relay({ opens: 700, holds }));
      void lists.readFromHolder();
      void lists.refresh();
      assert.equal(lists.isHydrated(), false);
      const began = app[load]();
      await until(() => list.textContent.includes("Shown"), 6000);
      assert.match(list.textContent, /Shown/);
      await began;
      assert.equal(app.isFeedActive(feed), true, "the same feed as before");
      // The one subscription still belongs to the list that is shown.
      videos.publish(film("Later", APPROVED, NOW));
      await until(() => list.textContent.includes("Later"), 3000);
      assert.match(list.textContent, /Later/);
      assert.doesNotMatch(list.textContent, /Never|Fetching/);
      assert.deepEqual(refused, [], "nothing left this machine");
    });
  }
}
