// The embed follows the site's lists like a direct link: it waits for them, and shows nothing of a video
// before. A relay on this machine, really signed lists, made-up accounts.
import { refused } from "./test-helpers/only-this-machine.mjs";
import { ADMIN_KEY } from "./test-helpers/made-up-admin.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { WebSocket, WebSocketServer } from "ws";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM(
  '<!doctype html><title>bitvid | Embed</title><p id="embedStatus"></p><video id="embedVideo" controls></video>',
  { url: "https://bitvid.example/embed.html" },
);
globalThis.window = window;
for (const name of ["document", "location", "HTMLElement", "HTMLVideoElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver"]) {
  globalThis[name] = window[name];
}
const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
await new Promise((resolve) => server.once("listening", resolve));
globalThis.WebSocket = class extends WebSocket {
  constructor(url, ...rest) {
    super(`ws://127.0.0.1:${server.address().port}/${new URL(url).hostname}`, ...rest); // Every relay is this one.
    this.on("error", () => {});
  }
};
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
globalThis.NostrTools = window.NostrTools = library;
const { nostrClient } = await import("../js/nostrClientFacade.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);
const { accessControl } = await import("../js/accessControl.js");
const { setWhitelistMode } = await import("../js/config.js");

const RELAY = "wss://relay-one.example";
const NOT_HERE = "This video isn't available on BitVid.";
const NOTHING_TO_PLAY = "No playback sources found for this video.";
const key = (byte) => Uint8Array.from(Buffer.from(byte.repeat(32), "hex"));
const [APPROVED, BLOCKED, STRANGER] = ["d4", "d3", "d5"].map(key);
const NOW = Math.floor(Date.now() / 1000);
const film = (by) => library.finalizeEvent({
  kind: 30078, created_at: NOW - 100, tags: [["d", "one"], ["t", "video"]],
  content: JSON.stringify({ version: 3, videoRootId: "one", title: "A film", url: "https://files.example/v.mp4", mode: "live", isPrivate: false }),
}, by);
// The same as another app publishes it.
const fromElsewhere = (by, kind = 34235, more = []) => library.finalizeEvent({
  kind, created_at: NOW - 100, content: "",
  tags: [["d", "one"], ["title", "A film"], ["imeta", "url https://files.example/v.mp4", "m video/mp4"], ...more],
}, by);
const list = (name, tags) =>
  library.finalizeEvent({ kind: 30000, created_at: NOW - 1000, content: "", tags: [["d", `bitvid:admin:${name}`], ...tags] }, ADMIN_KEY);
const people = (...keys) => keys.map((secret) => ["p", library.getPublicKey(secret)]);
const lists = [list("whitelist", people(APPROVED, BLOCKED)), list("blacklist", people(BLOCKED))];

let holds = [];
let later = 0; // The lists come this many milliseconds after the question.
const asksForLists = (filters) => filters.some((filter) => filter.kinds?.includes(30000));
server.on("connection", (connection) => connection.on("message", (message) => {
  const [type, id, ...filters] = JSON.parse(message);
  if (type !== "REQ") return;
  setTimeout(() => {
    holds.filter((event) => library.matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
    connection.send(JSON.stringify(["EOSE", id]));
  }, asksForLists(filters) ? later : 0);
}));
let passed = 0;
const step = (name, run) => test(name, { timeout: 60000 }, async () => {
  await run();
  passed += 1;
});
const STEPS = 13;
after(() => {
  // The embed's own timers go on, so this ends the process, with the right code.
  setTimeout(() => process.exit(passed === STEPS && !refused.length ? 0 : 1), 50);
  assert.deepEqual(refused, [], "nothing left this machine");
});

const status = window.document.getElementById("embedStatus");
let visits = 0;
/** Opens the embed as somebody new, or with what the browser kept. */
async function open(video, relayHolds, { isNew = true, link } = {}) {
  // The visit before is over: nothing it still asks may answer in this one.
  await accessControl._refreshPromise.catch(() => {});
  await accessControl._reading;
  holds = [video, ...relayHolds];
  if (isNew) localStorage.clear();
  accessControl._applyState({});
  Object.assign(accessControl, { isRead: false, hasLoaded: false });
  if (!isNew) accessControl._hydrateFromCache();
  Object.assign(nostrClient, { relays: [RELAY], readRelays: [RELAY], writeRelays: [RELAY] });
  window.history.replaceState(null, "", `/embed.html?pointer=${link || library.nip19.neventEncode({ id: video.id, relays: [RELAY] })}`);
  window.__bitvidEmbedStarted = false;
  window.document.title = "bitvid | Embed";
  status.textContent = "";
  await import(`../js/embed.js?visit=${(visits += 1)}`);
}
const isPlaying = () => window.document.title === "A film | bitvid embed";
async function settled() {
  for (let i = 0; i < 500 && !isPlaying() && ![NOT_HERE, NOTHING_TO_PLAY].includes(status.textContent); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return isPlaying() ? "plays" : status.textContent;
}

step("an approved creator's video plays", async () => {
  await open(film(APPROVED), lists);
  assert.equal(await settled(), "plays");
});

step("blocked, not approved, or this one video blocked: the quiet line, and no title", async () => {
  const single = film(APPROVED);
  for (const [video, holdings] of [
    [film(BLOCKED), lists],
    [film(STRANGER), lists],
    [single, [...lists, list("event-blacklist", [["e", single.id]])]],
  ]) {
    await open(video, holdings);
    assert.equal(await settled(), NOT_HERE);
    assert.equal(accessControl.isRead, true, "because of the lists, not for want of them");
    assert.equal(window.document.title, "bitvid | Embed");
    assert.ok(!window.document.getElementById("embedVideo").getAttribute("poster"));
    assert.ok(!window.document.body.textContent.includes("A film"));
    assert.equal(window.document.getElementById("embedVideo").hasAttribute("controls"), false);
  }
});

step("until the lists are there, nothing of the video is shown", async () => {
  later = 2000;
  await open(film(APPROVED), lists);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.match(status.textContent, /Resolving/);
  assert.equal(isPlaying(), false);
  assert.equal(await settled(), "plays");
  later = 0;
});

step("nobody has the lists: nobody is approved", async () => {
  await open(film(APPROVED), []);
  assert.equal(await settled(), NOT_HERE);
  assert.equal(accessControl.isRead, false);
});

step("the lists can't be had now: the copy from an earlier visit counts", async () => {
  await open(film(APPROVED), lists);
  assert.equal(await settled(), "plays");
  await open(film(APPROVED), [], { isNew: false });
  assert.equal(await settled(), "plays");
  await open(film(BLOCKED), [], { isNew: false });
  assert.equal(await settled(), NOT_HERE);
});

step("blocked since the last visit: the new list counts", async () => {
  await open(film(APPROVED), lists);
  assert.equal(await settled(), "plays");
  const newer = library.finalizeEvent({ kind: 30000, created_at: NOW, content: "", tags: [["d", "bitvid:admin:whitelist"]] }, ADMIN_KEY);
  await open(film(APPROVED), [newer, lists[1]], { isNew: false });
  assert.equal(await settled(), NOT_HERE);
});

step("an open site: everybody but the blocked", async () => {
  setWhitelistMode(false);
  await open(film(STRANGER), lists);
  setWhitelistMode(false); // The visit began with an empty browser.
  assert.equal(await settled(), "plays");
  await open(film(BLOCKED), lists);
  setWhitelistMode(false);
  assert.equal(await settled(), NOT_HERE);
});

const address = (video) => library.nip19.naddrEncode({
  kind: video.kind, pubkey: video.pubkey, identifier: "one", relays: [RELAY],
});
step("a video from another app plays, whichever kind and link", async () => {
  for (const kind of [21, 22, 34235, 34236]) {
    const video = fromElsewhere(APPROVED, kind);
    for (const link of [undefined, video.id, ...(kind > 30000 ? [address(video)] : [])]) {
      nostrClient.allEvents.clear();
      nostrClient.rawEvents.clear();
      await open(video, lists, { link });
      assert.equal(await settled(), "plays", `${kind} ${link || "with a relay"}`);
    }
  }
});

step("a video from another app, not approved or blocked: the quiet line, and no title", async () => {
  for (const video of [fromElsewhere(STRANGER), fromElsewhere(BLOCKED)]) {
    for (const link of [undefined, video.id, address(video)]) {
      await open(video, lists, { link });
      assert.equal(await settled(), NOT_HERE);
      assert.equal(accessControl.isRead, true, "because of the lists, not for want of them");
      assert.equal(window.document.title, "bitvid | Embed");
      assert.ok(!window.document.body.textContent.includes("A film"));
    }
  }
});

step("what another app marks as sensitive is left out, as on the site", async () => {
  await open(fromElsewhere(APPROVED, 21, [["content-warning", "yes"]]), lists);
  assert.equal(await settled(), NOT_HERE);
});

step("with nothing to play it says so, whoever it's from", async () => {
  for (const by of [APPROVED, STRANGER]) {
    const video = library.finalizeEvent({ kind: 21, created_at: NOW, content: "", tags: [["title", "A film"]] }, by);
    for (const link of [undefined, video.id]) {
      await open(video, lists, { link });
      assert.equal(await settled(), NOTHING_TO_PLAY);
      assert.equal(nostrClient.allEvents.has(video.id), false, "and isn't kept");
    }
  }
});

step("a direct link finds it too, also where an earlier visit kept an entry it couldn't read", async () => {
  const { NostrService } = await import("../js/services/nostrService.js");
  const service = new NostrService();
  service.nostrClient = nostrClient;
  const video = fromElsewhere(APPROVED, 34235);
  holds = [video, ...lists];
  for (const kept of [null, { id: video.id, invalid: true, reason: "unsupported" }]) {
    for (const map of [nostrClient.allEvents, nostrClient.rawEvents, service.ensureVideosMap()]) map.clear();
    if (kept) nostrClient.allEvents.set(video.id, kept);
    const found = await service.getOldEventById(video.id);
    assert.equal(found?.title, "A film");
    assert.equal(found.pubkey, video.pubkey);
  }
});

step("a direct link asks the lists too: approved opens, not approved or blocked doesn't", async () => {
  const { NostrService } = await import("../js/services/nostrService.js");
  const { createPlaybackCoordinator } = await import("../js/app/playbackCoordinator.js");
  const service = new NostrService();
  service.nostrClient = nostrClient;
  const quiet = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
  const OPENS = new Error("opens"); // The lists come before the first look at the film.
  const follow = async (video) => {
    await open(video, lists); // A new visit: its embed reads the lists.
    await settled();
    for (const map of [nostrClient.allEvents, nostrClient.rawEvents, service.ensureVideosMap()]) map.clear();
    const said = [];
    const app = {
      ...createPlaybackCoordinator({ nostrClient, accessControl, devLogger: quiet, userLogger: quiet }),
      videosMap: new Map(), blacklistedEventIds: new Set(), setLastModalTrigger() {},
      getOldEventById: (id) => service.getOldEventById(id),
      safeEncodeNpub: (pubkey) => library.nip19.npubEncode(pubkey),
      showError: (text) => said.push(text),
      decorateVideoModeration() { throw OPENS; },
    };
    await app.playVideoByEventId(video.id).catch((error) => said.push(error === OPENS ? "opens" : String(error)));
    return said;
  };
  for (const make of [film, fromElsewhere]) {
    assert.deepEqual(await follow(make(APPROVED)), ["opens"]);
    assert.deepEqual(await follow(make(STRANGER)), ["This content is not from a whitelisted author."]);
    assert.deepEqual(await follow(make(BLOCKED)), ["This content has been removed or is not allowed."]);
  }
});
