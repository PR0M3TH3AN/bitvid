// The lists of videos begin before the slowest relay has answered, but never
// before the admins' lists are read (five seconds at most), and not for somebody whose own lists still
// have to come. Relays on this machine play the fast, the slow and the shut one.
import { refused } from "./test-helpers/only-this-machine.mjs";
import { ADMIN_KEY } from "./test-helpers/made-up-admin.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { JSDOM } from "jsdom";
import { WebSocket, WebSocketServer } from "ws";

globalThis.window ??= globalThis;
// Before the library, which keeps the one it finds. No other address is ever reached.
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
const { nostrClient } = await import("../js/nostrClientFacade.js");
const { NostrClient, setActiveSigner, clearActiveSigner } = await import("../js/nostr/client.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);
const { registerNostrClient } = await import("../js/nostrClientRegistry.js");
const { Application } = await import("../js/app.js");
const { accessControl } = await import("../js/accessControl.js");
const { setWhitelistMode } = await import("../js/config.js");
const { openListsEarly } = await import("../js/app/openListsEarly.js");
const { relayManager } = await import("../js/relayManager.js");
const { subscriptions } = await import("../js/subscriptions.js");
const { profileCache } = await import("../js/state/profileCache.js");
const { VideoListView } = await import("../js/ui/views/VideoListView.js");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters, nip19, nip44 } = library;
const { document } = new JSDOM("<body></body>", { pretendToBeVisual: true }).window;
globalThis.document = document;
globalThis.HTMLElement = document.defaultView.HTMLElement;

const [BLOCKED, OTHER] = ["b", "c"].map((digit) => digit.repeat(64));
const CURATOR_KEY = generateSecretKey();
const CURATOR = getPublicKey(CURATOR_KEY);
const NOW = Math.floor(Date.now() / 1000);
let count = 0;
const adminList = (name, tags = [], created_at = NOW - 1000, key = ADMIN_KEY) =>
  finalizeEvent({ kind: 30000, created_at, content: "", tags: [["d", `bitvid:admin:${name}`], ...tags] }, key);
// As a relay hands it over: whatever the library noted while signing is gone.
const changed = (event, change) => ({ ...JSON.parse(JSON.stringify(event)), ...change });
const blocks = (...keys) => adminList("blacklist", keys.map((key) => ["p", key]));

const open = [];
/** A relay that connects after `opens` ms (null: never) and answers after `answers` ms. */
async function relay({ opens = 0, answers = 0, holds = [] } = {}) {
  const sockets = new WebSocketServer({ noServer: true });
  const server = createServer().on("upgrade", (request, socket, head) => {
    socket.on("error", () => {});
    if (opens === null) return;
    setTimeout(() => sockets.handleUpgrade(request, socket, head, (connection) =>
      connection.on("message", (message) => {
        const [type, id, ...filters] = JSON.parse(message);
        if (type === "EVENT") {
          holds.push(id);
          connection.send(JSON.stringify(["OK", id.id, true, ""]));
        }
        if (type !== "REQ") return;
        setTimeout(() => {
          holds.filter((event) => matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
          connection.send(JSON.stringify(["EOSE", id]));
        }, answers);
      })), opens);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.push({ server, sockets });
  const name = `relay-${(count += 1)}.example`;
  doors.set(name, server.address().port);
  return { url: `wss://${name}`, holds };
}

const quiet = { restoreLocalData: async () => {}, saveLocalData() {}, populateNip71MetadataForVideos: async () => {}, scheduleStoredRemoteSignerRestore() {} };
let clients = [];
async function visit(...relays) {
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = relays.map(({ url }) => url);
  Object.assign(client, quiet);
  registerNostrClient(client);
  clients.push(client);
  void client.init();
  await client.poolReady;
  const lists = new accessControl.constructor();
  return { client, lists, begin: Date.now() };
}

// These are about the block list: whoever is on no list is let in, so the whitelist is off.
beforeEach(() => {
  localStorage.clear();
  setWhitelistMode(false);
});
afterEach(() => {
  for (const client of clients) {
    client.resetRelayReconnectState();
    client.pool?.close?.(client.relays);
  }
  clients = [];
  registerNostrClient(nostrClient);
  for (const { server, sockets } of open.splice(0)) {
    sockets.clients.forEach((connection) => connection.terminate());
    server.closeAllConnections();
    server.close();
  }
});
test("a first visit: the relay that holds the lists is enough, a shut one isn't waited for", async () => {
  const { lists, begin } = await visit(await relay({ holds: [blocks(BLOCKED)] }), await relay({ opens: null }));
  assert.equal(lists.isHydrated(), false);
  assert.equal(await lists.readFromHolder(), true);
  assert.ok(Date.now() - begin < 2000);
  assert.equal(lists.canAccess(BLOCKED), false);
  assert.equal(lists.canAccess(OTHER), true);
});

test("the fastest relay has no lists: the slower one that holds them is waited for", async () => {
  const { lists, begin } = await visit(await relay(), await relay({ opens: 1500, holds: [blocks(BLOCKED)] }));
  assert.equal(await lists.readFromHolder(), true);
  assert.ok(Date.now() - begin >= 1400);
  assert.equal(lists.canAccess(BLOCKED), false);
});

test("two relays hold a list: the newer one counts, also when it answers later", async () => {
  const old = adminList("blacklist", [["p", OTHER]], NOW - 5000);
  const { client, lists } = await visit(await relay({ answers: 100, holds: [old] }), await relay({ answers: 900, holds: [blocks(BLOCKED)] }));
  await client.init(); // Both are connected.
  await lists.readFromHolder();
  assert.equal(lists.canAccess(BLOCKED), false);
  assert.equal(lists.canAccess(OTHER), true);
});

test("a single video the admins hide is among what is read", async () => {
  const film = "e".repeat(64);
  const { lists } = await visit(await relay({ holds: [blocks(BLOCKED), adminList("event-blacklist", [["e", film]])] }));
  await lists.readFromHolder();
  assert.equal(lists.isEventBlacklisted(film), true);
});

test("every relay has answered and none has a list: nobody is left to ask, and nothing is kept", async () => {
  const { client, lists } = await visit(await relay(), await relay());
  await client.init();
  assert.equal(await lists.readFromHolder(), false);
  await lists.refresh();
  assert.equal(lists.isRead, false);
  assert.equal(new accessControl.constructor().isRead, false, "the next visit asks again");
});

test("a list that was read and is empty counts as read, and is kept", async () => {
  const { lists } = await visit(await relay({ holds: [blocks()] }));
  assert.equal(await lists.readFromHolder(), true);
  assert.equal(new accessControl.constructor().isRead, true);
});

test("what older versions kept still hides, but is read again before it counts", async () => {
  const film = "e".repeat(64);
  const keep = (blacklist, eventBlacklist = []) =>
    localStorage.setItem("bitvid_admin_state_v1", JSON.stringify({ editors: [], whitelist: [], blacklist, eventBlacklist, read: true }));
  keep([]);
  assert.equal(new accessControl.constructor().isRead, false);
  keep([nip19.npubEncode(BLOCKED)], [film]);
  const kept = new accessControl.constructor();
  assert.equal(kept.isRead, false);
  assert.equal(kept.canAccess(BLOCKED), false);
  // A relay without the block list changes nothing about that.
  const without = await visit(await relay({ holds: [adminList("editors", [["p", OTHER]])] }));
  await without.client.init();
  await without.lists.refresh();
  for (const now of [without.lists, new accessControl.constructor()]) {
    assert.equal(now.isRead, false);
    assert.equal(now.canAccess(BLOCKED), false);
    assert.equal(now.isEventBlacklisted(film), true);
  }
  // The relay's list names somebody else, and that one is kept from now on.
  const { lists } = await visit(await relay({ holds: [blocks(OTHER)] }));
  assert.equal(await lists.readFromHolder(), true);
  for (const now of [lists, new accessControl.constructor()]) {
    assert.equal(now.isRead, true);
    assert.equal(now.canAccess(BLOCKED), true);
    assert.equal(now.isEventBlacklisted(film), false, "nothing of the old copy is left over");
  }
});

test("each list counts by itself: one that nobody has this time stays, the others are new", async () => {
  const [film, other] = ["e".repeat(64), "f".repeat(64)];
  const holds = [blocks(BLOCKED), adminList("event-blacklist", [["e", film]])];
  const { client, lists } = await visit(await relay({ holds }));
  await client.init();
  await lists.readFromHolder();
  // The block list is gone from the relay, and the list of single videos is newer.
  holds.splice(0, 2, adminList("event-blacklist", [["e", other]], NOW));
  await lists.refresh();
  for (const now of [lists, new accessControl.constructor()]) {
    assert.equal(now.canAccess(BLOCKED), false);
    assert.equal(now.isEventBlacklisted(other), true);
    assert.equal(now.isEventBlacklisted(film), false);
  }
});

test("a list that is there and empty counts as empty: the last name can be taken off", async () => {
  const film = "e".repeat(64);
  const holds = [blocks(BLOCKED), adminList("event-blacklist", [["e", film]])];
  const { client, lists } = await visit(await relay({ holds }));
  await client.init();
  await lists.readFromHolder();
  assert.equal(lists.canAccess(BLOCKED), false);
  holds.splice(0, 2, adminList("blacklist", [], NOW), adminList("event-blacklist", [], NOW));
  await lists.refresh();
  for (const now of [lists, new accessControl.constructor()]) {
    assert.equal(now.isRead, true);
    assert.equal(now.canAccess(BLOCKED), true);
    assert.equal(now.isEventBlacklisted(film), false);
  }
});

test("a relay with an older copy of a list doesn't replace the newer one this browser has", async () => {
  const film = "e".repeat(64);
  const [older, newer] = [blocks(OTHER), adminList("blacklist", [["p", BLOCKED]], NOW)];
  const videos = (created_at, ...ids) => adminList("event-blacklist", ids.map((id) => ["e", id]), created_at);
  const first = await visit(await relay({ holds: [newer, videos(NOW - 1000, film)] }));
  await first.client.init();
  await first.lists.readFromHolder();
  assert.equal(first.lists.canAccess(BLOCKED), false);
  // Next visit: another relay, whose block list is older and whose list of videos is newer.
  const holds = [older, videos(NOW)];
  const next = await visit(await relay({ holds }));
  await next.client.init();
  await next.lists.refresh();
  for (const now of [next.lists, new accessControl.constructor()]) {
    assert.equal(now.isRead, true);
    assert.equal(now.canAccess(BLOCKED), false);
    assert.equal(now.canAccess(OTHER), true);
    assert.equal(now.isEventBlacklisted(film), false, "each list has a date of its own");
  }
  // The admin takes the name off again.
  holds.splice(0, 1, adminList("blacklist", [], NOW + 5));
  await next.lists.refresh();
  assert.equal(next.lists.canAccess(BLOCKED), true);
});

test("a site without a block list: its other lists are taken anew each time", async () => {
  const film = "e".repeat(64);
  localStorage.setItem("bitvid_admin_state_v1", JSON.stringify({ editors: [nip19.npubEncode(OTHER)] }));
  const holds = [adminList("event-blacklist", [["e", film]])];
  const { client, lists } = await visit(await relay({ holds }));
  await client.init();
  await lists.refresh();
  assert.equal(lists.isEventBlacklisted(film), true);
  holds.splice(0, 1, adminList("event-blacklist", [], NOW));
  await lists.refresh();
  assert.equal(lists.isEventBlacklisted(film), false);
});

test("what was read stays when later nobody has the lists", async () => {
  const holder = await relay({ holds: [blocks(BLOCKED)] });
  const { lists } = await visit(holder);
  await lists.readFromHolder();
  localStorage.clear(); // A browser that keeps nothing.
  await visit(await relay());
  await lists.refresh();
  assert.equal(lists.canAccess(BLOCKED), false);
});

test("lists that point to other people's lists are read with those", async () => {
  const sources = adminList("community:blacklist:sources", [["a", `30000:${CURATOR}:bitvid:admin:community:blacklist:one`]]);
  const theirs = adminList("community:blacklist:one", [["p", BLOCKED]], NOW - 1000, CURATOR_KEY);
  const notTheirs = changed(adminList("community:blacklist:one", [["p", OTHER]], NOW), { pubkey: CURATOR });
  const { client, lists } = await visit(await relay({ holds: [blocks(), sources, theirs, notTheirs] }));
  await client.init();
  assert.equal(await lists.readFromHolder(), true);
  assert.equal(lists.canAccess(BLOCKED), false);
  assert.equal(lists.canAccess(OTHER), true, "a list that isn't the curator's counts as not there");
});

test("one question to several relays: a wrong copy doesn't stand in the way of the genuine one", async () => {
  const sources = adminList("community:blacklist:sources", [["a", `30000:${CURATOR}:bitvid:admin:community:blacklist:one`]]);
  const theirs = adminList("community:blacklist:one", [["p", BLOCKED]], NOW - 1000, CURATOR_KEY);
  const wrong = changed(theirs, { sig: "0".repeat(128) });
  const { client, lists } = await visit(
    await relay({ holds: [blocks(), sources, wrong] }),
    await relay({ answers: 300, holds: [blocks(), sources, theirs] }),
    await relay({ answers: 600, holds: [wrong] }),
  );
  await client.init();
  const found = await client.pool.list(client.relays, [{ kinds: [30000], authors: [CURATOR] }]);
  assert.deepEqual([...new Set(found.map(({ sig }) => sig))], [theirs.sig]);
  assert.equal(await lists.readFromHolder(), true);
  assert.equal(lists.canAccess(BLOCKED), false);
});

test("a list whose signature is wrong counts as not there: the next relay's copy is used", async () => {
  const real = blocks(BLOCKED);
  const wrong = [
    changed(adminList("blacklist", [["p", OTHER]], NOW), { sig: "0".repeat(128) }),
    changed(real, { tags: [real.tags[0], ["p", OTHER]] }), // The same id, with other people in it.
    changed(adminList("blacklist", [["p", OTHER]], NOW, generateSecretKey()), { pubkey: real.pubkey }),
  ];
  const { client, lists } = await visit(await relay({ holds: wrong }), await relay({ answers: 600, holds: [real] }));
  await client.init();
  assert.equal(await lists.readFromHolder(), true);
  assert.equal(lists.canAccess(BLOCKED), false);
  assert.equal(lists.canAccess(OTHER), true);
  await lists.refresh();
  assert.equal(lists.canAccess(OTHER), true, "nor does the second question take it");
});

test("only wrong lists: nothing is read and nothing is kept", async () => {
  const wrong = changed(blocks(OTHER), { sig: "0".repeat(128) });
  const { client, lists } = await visit(await relay({ holds: [wrong] }));
  await client.init();
  assert.equal(await lists.readFromHolder(), false);
  assert.equal(lists.canAccess(OTHER), true);
  assert.equal(new accessControl.constructor().isRead, false);
});

test("a person's own lists are checked too, and the other relay's copy counts", async () => {
  const secret = generateSecretKey();
  const list = (kind, d, key, created_at) =>
    finalizeEvent({ kind, created_at, content: "", tags: [...(d ? [["d", d]] : []), ["p", key]] }, secret);
  const kinds = [[30000, "subscriptions"], [10000], [30002, "user-blocks"], [30015, "bitvid:tag-preferences"]];
  const real = kinds.map(([kind, d]) => list(kind, d, BLOCKED, NOW - 500));
  const wrong = kinds.map(([kind, d]) => changed(list(kind, d, OTHER, NOW), { sig: "1".repeat(128) }));
  const [first, second] = [await relay({ holds: wrong }), await relay({ holds: real })];
  const { client } = await visit(first, second);
  await client.init();
  for (const [index, [kind, dTag]] of kinds.entries()) {
    const events = await client.fetchListIncrementally({ kind, dTag, pubkey: getPublicKey(secret), relayUrls: [first.url, second.url], since: 0 });
    assert.deepEqual(events.map(({ id }) => id), [real[index].id], `kind ${kind}`);
  }
});

test("the relay that has the lists refuses at first: bitvid goes on asking, and says what is blocked", { timeout: 15000 }, async () => {
  const holder = await relay({ holds: [blocks(BLOCKED)] });
  const name = new URL(holder.url).hostname;
  const port = doors.get(name);
  doors.delete(name); // Nobody opens there yet.
  const { lists, begin } = await visit(await relay(), holder);
  const said = new Promise((resolve) => lists.onBlacklistChange(resolve));
  const reading = lists.readFromHolder();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal(lists.isRead, false);
  assert.equal(lists.canAccess(BLOCKED), true);
  doors.set(name, port);
  assert.deepEqual(await said, [nip19.npubEncode(BLOCKED)]);
  assert.ok(Date.now() - begin >= 1900);
  assert.equal(await reading, true);
  assert.equal(lists.canAccess(BLOCKED), false);
});

test("the built-in list holds from the first card on, before any list is read", async () => {
  const film = (title, key) => finalizeEvent({
    kind: 30078, created_at: NOW - 60, tags: [["t", "video"], ["d", title]],
    content: JSON.stringify({ version: 3, videoRootId: title, title, url: "https://films.example/one.mp4", mode: "live", deleted: false, isPrivate: false }),
  }, key);
  // The made-up account at the top of js/neverShown.js.
  const never = film("Never", Uint8Array.from(Buffer.from("c1".repeat(32), "hex")));
  const { client, lists } = await visit(await relay({ holds: [never, film("Shown", generateSecretKey())] }), await relay({ opens: null }));
  const first = await new Promise((resolve) => client.subscribeVideos(resolve, { limit: 10 }));
  assert.equal(lists.isRead, false);
  assert.deepEqual(first.map(({ title }) => title), ["Shown"]);
  assert.deepEqual([...client.allEvents.values()].map(({ title }) => title), ["Shown"]);
});

const page = (extra = {}) => ({ prepared: 0, async prepareLists() { this.prepared += 1; }, ...extra });
const early = (app, accessControl, extra) => openListsEarly(app, { poolReady: Promise.resolve(), accessControl, waitMs: 60, ...extra });

test("the first cards wait for the lists, and five seconds at most", { timeout: 3000 }, async () => {
  const [app, begin] = [page(), Date.now()];
  assert.equal(await early(app, { readFromHolder: () => new Promise(() => {}) }), true);
  assert.ok(Date.now() - begin >= 55);
  assert.equal(app.prepared, 1);
  const source = await readFile(new URL("../js/app/openListsEarly.js", import.meta.url), "utf8");
  assert.match(source, /LISTS_WAIT_MS = 5000;/);
});

test("nothing begins early for somebody signed in, or who signs in meanwhile", async () => {
  const kept = { readFromHolder: async () => true };
  const before = page({ activeProfilePubkey: OTHER });
  assert.equal(await early(before, kept), false);
  const meanwhile = page();
  const dialogs = Promise.resolve().then(() => (meanwhile.pubkey = OTHER));
  assert.equal(await early(meanwhile, kept, { dialogs }), false);
  assert.equal(before.prepared + meanwhile.prepared, 0);
});

/** The real order of the start, with the steps that don't matter here left out. */
function startOf(steps) {
  const app = Object.create(Application.prototype);
  const nothing = async () => {};
  Object.defineProperties(app, {
    activeProfilePubkey: { value: steps.account || null, writable: true },
    pubkey: { value: null, writable: true },
    currentVideo: { value: null, writable: true },
  });
  return Object.assign(app, {
    initializeServices: nothing, initializeUIResources: nothing, initializeUserInterface() {},
    _initTrustedSeeds: nothing, _initViewCounter() {}, _initAccessControl: nothing,
    _initWatchHistory: nothing, _rebuildBlacklistedEventIds() {}, checkUrlParams() {},
    setupEventListeners: () => steps.said.push("listening"),
    performAutoLogin: steps.signIn || nothing,
  });
}
function useDefaultClient(relays) {
  Object.assign(nostrClient, quiet, { initPromise: null, relays, readRelays: relays, writeRelays: relays });
  clients.push(nostrClient);
}

test("signed out: the lists begin while the relays still connect, with everything listening", async () => {
  useDefaultClient([(await relay({ opens: 2500 })).url]);
  localStorage.setItem("bitvid_admin_state_v1", JSON.stringify({ read: true, checked: true, blacklist: [nip19.npubEncode(BLOCKED)] }));
  accessControl._hydrateFromCache();
  const said = [];
  const app = startOf({ said });
  app.checkUrlParams = () => said.push("link");
  const begin = Date.now();
  await app.init({
    pageReady: () => said.push("page"),
    listsReady: () => said.push(accessControl.canAccess(BLOCKED) ? "lists unread" : Date.now() - begin < 1000 ? "lists at once" : "lists late"),
  });
  assert.deepEqual(said, ["page", "listening", "lists at once", "link"]);
  assert.ok(Date.now() - begin >= 2400);
});

test("a link's video doesn't replace the one somebody opened meanwhile", async () => {
  const app = startOf({ said: [] });
  app.currentVideo = { id: "chosen" };
  app.checkUrlParams = () => assert.fail("the link would open over it");
  await app.finalizeInitialization();
});

test("signed in: a slow relay that holds the person's real list is heard before anything is saved", async () => {
  const secret = generateSecretKey();
  const me = getPublicKey(secret);
  const shared = nip44.v2.utils.getConversationKey(secret, me);
  const people = (event) => JSON.parse(nip44.v2.decrypt(event.content, shared)).map((tag) => tag[1]).sort();
  const real = finalizeEvent({
    kind: 30000, created_at: NOW - 5000, tags: [["d", "subscriptions"], ["encrypted", "nip44_v2"]],
    content: nip44.v2.encrypt(JSON.stringify([["p", OTHER]]), shared),
  }, secret);
  const fast = await relay();
  const slow = await relay({ opens: 2500, holds: [real] });
  profileCache.setActiveProfile(me);
  relayManager.setEntries([fast, slow].map(({ url }) => ({ url, mode: "both" })), { allowEmpty: false, updateClient: false });
  useDefaultClient([fast.url, slow.url]);
  setActiveSigner({
    type: "nsec", pubkey: me, canSign: () => true,
    signEvent: async (event) => finalizeEvent(event, secret),
    nip44Encrypt: async (_key, text) => nip44.v2.encrypt(text, shared),
    nip44Decrypt: async (_key, text) => nip44.v2.decrypt(text, shared),
  });
  const mine = new subscriptions.constructor();
  mine.ensureSubscriptionListSubscription = () => {};
  mine.refreshActiveFeed = async () => null;

  const said = [];
  const begin = Date.now();
  const app = startOf({
    said, account: me,
    signIn: async () => {
      said.push(Date.now() - begin >= 2400 ? "signed in after the slow relay" : "signed in too soon");
      nostrClient.pubkey = me;
      await mine.addChannel(BLOCKED, me); // Subscribes to somebody at once.
      said.push("saved");
    },
  });
  await app.init({ pageReady: () => said.push("page"), listsReady: () => said.push("lists") });
  nostrClient.pubkey = "";
  clearActiveSigner();
  mine.reset();

  assert.deepEqual(said, ["page", "signed in after the slow relay", "saved", "listening"]);
  for (const { holds } of [fast, slow]) {
    const latest = holds.filter((event) => event.kind === 30000).at(-1);
    assert.deepEqual(people(latest), [BLOCKED, OTHER]);
  }
});

test("a relay that connects after its question gave up is asked again", async () => {
  const film = finalizeEvent({
    kind: 30078, created_at: NOW - 60, tags: [["t", "video"], ["d", "one"]],
    content: JSON.stringify({ version: 3, videoRootId: "one", title: "Late film", url: "https://films.example/one.mp4", mode: "live", deleted: false, isPrivate: false }),
  }, generateSecretKey());
  const { client } = await visit(await relay(), await relay({ opens: 5500, holds: [film] }));
  const titles = await new Promise((resolve) => {
    const feed = client.subscribeVideos((videos) => {
      feed.unsub();
      resolve(videos.map(({ title }) => title));
    }, { limit: 10 });
    setTimeout(() => resolve([]), 12000).unref();
  });
  assert.deepEqual(titles, ["Late film"]);
});

test("late videos join after what is on the screen; without them the order is by date", () => {
  document.body.innerHTML = '<div id="list"></div>';
  const list = document.getElementById("list");
  const view = new VideoListView({ document, utils: { dedupeVideos: (videos) => [...videos] } });
  view.mount(list);
  const film = (id, created_at) => ({ id, videoRootId: id, title: id, created_at });
  // Three cards fit on this screen.
  const place = () => view.videoCardInstances.forEach(({ root }, index) => (root.getBoundingClientRect = () => ({ top: index * 300 })));
  const shown = () => [...list.querySelectorAll('[data-component="video-card"]')].map((card) => card.dataset.videoId);
  document.defaultView.innerHeight = 800;
  const first = [film("a", 90), film("b", 80), film("c", 70), film("d", 60)];
  view.render(first, { reason: "subscription" });
  place();
  const more = [...first, film("new", 100), film("between", 65)];
  view.render(more, { reason: "subscription" });
  assert.deepEqual(shown(), ["a", "b", "c", "new", "between", "d"]);
  place();
  view.render(more.filter(({ id }) => id !== "b"), { reason: "subscription" });
  assert.deepEqual(shown(), ["a", "c", "new", "between", "d"], "a hidden one goes");
  view.render(more, { reason: "admin-blacklist-change" });
  assert.deepEqual(shown(), ["new", "a", "b", "c", "between", "d"]);
});

test("nothing left this machine", () => assert.deepEqual(refused, []));
