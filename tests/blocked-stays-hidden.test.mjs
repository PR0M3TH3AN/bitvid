// A blocked account stays hidden whatever other list it's on, and the buttons for it say what really holds
// afterwards. Really signed lists, from relays on this machine.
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
const { accessControl } = await import("../js/accessControl.js");
const { setWhitelistMode } = await import("../js/config.js");
const { default: nostrService } = await import("../js/services/nostrService.js");
const { describeRefusal } = await import("../js/accessWords.js");
const { describeListChange, describeListProblem } = await import("../js/adminListWords.js");
const { setCurrentUserNpub } = await import("../js/state/appState.js");
const { createVideoMoreMenuPanel } = await import("../js/ui/components/videoMenuRenderers.js");
const { initChannelProfileView } = await import("../js/channelProfile.js");

const { finalizeEvent, getPublicKey, matchFilters, nip19 } = library;
const key = (byte) => Uint8Array.from(Buffer.from(byte.repeat(32), "hex"));
const MODERATOR_KEY = key("b1");
const CURATOR_KEY = key("b2");
const [ADMIN, MODERATOR, CURATOR, BOTH, APPROVED] =
  [ADMIN_KEY, MODERATOR_KEY, CURATOR_KEY, key("c3"), key("c2")].map((secret) => getPublicKey(secret));
const npub = nip19.npubEncode;
const NOW = Math.floor(Date.now() / 1000);
const list = (name, keys = [], { at = NOW - 1000, by = ADMIN_KEY, tags = keys.map((hex) => ["p", hex]) } = {}) =>
  finalizeEvent({ kind: 30000, created_at: at, content: "", tags: [["d", `bitvid:admin:${name}`], ...tags] }, by);
const editors = list("editors", [MODERATOR]);
const onBoth = () => [editors, list("whitelist", [BOTH, APPROVED]), list("blacklist", [BOTH])];

let open = [];
let clients = [];
let count = 0;
/** A relay that answers after `answers` ms, keeps the newest copy and takes what `takes` lets in. */
async function relay({ opens = 0, answers = 0, holds = [], takes = () => true } = {}) {
  const sockets = new WebSocketServer({ noServer: true });
  const server = createServer().on("upgrade", (request, socket, head) => {
    socket.on("error", () => {});
    if (opens === null) return;
    sockets.handleUpgrade(request, socket, head, (connection) =>
      connection.on("message", (message) => {
        const [type, id, ...filters] = JSON.parse(message);
        if (type === "EVENT") {
          const isTaken = takes(id);
          if (isTaken) holds.push(id);
          connection.send(JSON.stringify(["OK", id.id, isTaken, isTaken ? "" : "blocked: no"]));
        }
        if (type !== "REQ") return;
        setTimeout(() => {
          const name = (event) => event.pubkey + event.tags[0][1];
          holds
            .filter((event) => matchFilters(filters, event))
            .filter((event) => !holds.some((other) => name(other) === name(event) && other.created_at > event.created_at))
            .forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
          connection.send(JSON.stringify(["EOSE", id]));
        }, answers);
      }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.push({ server, sockets });
  const name = `relay-${(count += 1)}.example`;
  doors.set(name, server.address().port);
  return { url: `wss://${name}`, holds };
}

/** Somebody who opens the site for the first time. */
async function visit(...relays) {
  localStorage.clear();
  const client = new NostrClient();
  client.relays = client.readRelays = client.writeRelays = relays.map(({ url }) => url);
  Object.assign(client, {
    restoreLocalData: async () => {}, saveLocalData() {}, populateNip71MetadataForVideos: async () => {},
    scheduleStoredRemoteSignerRestore() {},
  });
  registerNostrClient(client);
  clients.push(client);
  void client.init();
  await client.poolReady;
  return new accessControl.constructor();
}
const signer = (secret, sign = (event) => finalizeEvent({ ...event }, secret)) =>
  setActiveSigner({ type: "nsec", pubkey: getPublicKey(secret), signEvent: async (event) => sign(event) });
const names = (holds, from = 0) => holds.slice(from).map((event) => event.tags[0][1].split(":").pop());

beforeEach(() => {
  setWhitelistMode(true);
  signer(ADMIN_KEY);
});
afterEach(() => {
  clearActiveSigner();
  for (const client of clients.splice(0)) {
    client.resetRelayReconnectState();
    client.pool?.close?.(client.relays);
  }
  registerNostrClient(nostrClient);
  for (const { server, sockets } of open.splice(0)) {
    sockets.clients.forEach((connection) => connection.terminate());
    server.closeAllConnections();
    server.close();
  }
  accessControl._applyState({});
});

function assertBlocked(lists) {
  for (const account of [BOTH, npub(BOTH), { pubkey: BOTH }, { npub: npub(BOTH) }]) {
    assert.equal(lists.canAccess(account), false);
  }
  assert.equal(lists.isBlacklisted(BOTH), true);
  assert.equal(lists.isApprovedCreator(BOTH), false, "not for kids either");
  assert.deepEqual(lists.getWhitelistPubkeys().filter((hex) => hex !== ADMIN), [APPROVED]);
  assert.match(describeRefusal(lists, BOTH), /has been blocked/);
  assert.equal(lists.canAccess(APPROVED), true);
}

for (const isOpen of [false, true]) {
  test(`on both lists means blocked, on ${isOpen ? "an open" : "an invite-only"} site`, async () => {
    setWhitelistMode(!isOpen);
    const lists = await visit(await relay({ holds: onBoth() }));
    await lists.refresh();
    assertBlocked(lists);
    assertBlocked(new accessControl.constructor()); // What the browser kept.
  });
}

for (const [first, name] of [["whitelist", "approved"], ["blacklist", "blocked"]]) {
  test(`the ${name} list comes first, the other one later`, async () => {
    const [mods, white, black] = onBoth();
    const [early, late] = first === "whitelist" ? [white, black] : [black, white];
    const lists = await visit(await relay({ holds: [mods, early] }), await relay({ holds: [late], answers: 700 }));
    let wasLetIn = false;
    lists.onWhitelistChange(() => (wasLetIn ||= lists.canAccess(BOTH)));
    await lists.readFromHolder();
    await lists.refresh();
    assertBlocked(lists);
    assert.equal(wasLetIn, false);
  });
}

test("lists, search and links leave the account's videos out", () => {
  accessControl._applyState({ whitelist: [npub(BOTH), npub(APPROVED)], blacklist: [npub(BOTH)] });
  const videos = [BOTH, APPROVED].map((pubkey) => ({ id: pubkey, pubkey, title: "A video", url: "https://files.example/v.mp4" }));
  assert.deepEqual(nostrService.filterVideos(videos).map(({ pubkey }) => pubkey), [APPROVED]);
});

test("the page of a blocked account shows nothing of it, also when the list comes later", async () => {
  const { window: page } = new JSDOM('<section class="channel-profile-container"><h2>A name</h2></section>', {
    url: `https://site.example/#view=channel-profile&npub=${npub(BOTH)}`,
  });
  const before = [globalThis.document, window.location];
  Object.assign(globalThis, { document: page.document, HTMLElement: page.HTMLElement });
  Object.defineProperty(window, "location", { value: page.location, configurable: true, writable: true });
  try {
    accessControl._applyState({ whitelist: [npub(BOTH)], blacklist: [npub(BOTH)] });
    await initChannelProfileView();
    assert.equal(page.document.body.textContent, "This channel isn't available.");

    page.document.querySelector("section").innerHTML = "<h2>A name</h2>";
    accessControl._applyState({ whitelist: [npub(BOTH)] });
    assert.equal(page.document.body.textContent, "A name");
    accessControl._applyState({ whitelist: [npub(BOTH)], blacklist: [npub(BOTH)] });
    assert.equal(page.document.body.textContent, "This channel isn't available.");
  } finally {
    globalThis.document = before[0];
    window.location = before[1];
  }
});

test("blocking an approved account takes it off the approved list, and unblocking doesn't put it back", async () => {
  const holder = await relay({ holds: [editors, list("whitelist", [BOTH, APPROVED]), list("blacklist")] });
  const lists = await visit(holder);
  await lists.refresh();
  assert.equal(lists.canAccess(BOTH), true);

  const blocked = await lists.addToBlacklist(npub(ADMIN), npub(BOTH));
  assert.deepEqual(blocked, { ok: true, wasApproved: true });
  assert.deepEqual(names(holder.holds, 3), ["blacklist", "whitelist"], "the block goes first");
  assert.equal(lists.canAccess(BOTH), false);
  const visitor = await visit(holder);
  await visitor.refresh();
  assertBlocked(visitor);
  assert.ok(!visitor.getWhitelist().includes(npub(BOTH)));

  assert.equal((await visitor.removeFromBlacklist(npub(ADMIN), npub(BOTH))).ok, true);
  const next = await visit(holder);
  await next.refresh();
  assert.equal(next.isBlacklisted(BOTH), false);
  assert.equal(next.canAccess(BOTH), false, "invite-only: not approved again");
  assert.equal(next.canAccess(APPROVED), true);
});

test("somebody on both lists isn't approved after the block is undone", async () => {
  const holder = await relay({ holds: onBoth() });
  const lists = await visit(holder);
  assert.equal((await lists.removeFromBlacklist(npub(ADMIN), npub(BOTH))).ok, true);
  assert.deepEqual(names(holder.holds, 3), ["whitelist", "blacklist"], "never approved and unblocked in between");
  assert.equal(lists.canAccess(BOTH), false);
});

test("an account that was never approved: only the block list is touched", async () => {
  const holder = await relay({ holds: [editors, list("whitelist", [APPROVED]), list("blacklist")] });
  const lists = await visit(holder);
  assert.deepEqual(await lists.addToBlacklist(npub(ADMIN), npub(BOTH)), { ok: true, wasApproved: false });
  assert.deepEqual(names(holder.holds, 3), ["blacklist"]);
});

test("only the block got through: it holds, and the button says what is missing", async () => {
  const takes = (event) => !event.tags[0][1].endsWith(":whitelist");
  const holder = await relay({ holds: [editors, list("whitelist", [BOTH, APPROVED]), list("blacklist")], takes });
  const lists = await visit(holder);
  const result = await lists.addToBlacklist(npub(ADMIN), npub(BOTH));
  assert.equal(result.ok, false);
  assert.equal(result.error, "still-approved");
  assert.match(describeListProblem(result.error), /^Blocked, but the account is still on the whitelist/);
  const visitor = await visit(holder);
  await visitor.refresh();
  assertBlocked(visitor);
});

test("the block didn't get through: the approved list isn't touched, and nothing says it worked", async () => {
  const takes = (event) => !event.tags[0][1].endsWith(":blacklist");
  const holder = await relay({ holds: [editors, list("whitelist", [BOTH]), list("blacklist")], takes });
  const lists = await visit(holder);
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(BOTH))).error, "publish-failed");
  assert.equal(holder.holds.length, 3);
  assert.equal(lists.canAccess(BOTH), true);
});

test("undoing a block got through only in part: still blocked, and said so", async () => {
  const takes = (event) => !event.tags[0][1].endsWith(":blacklist");
  const lists = await visit(await relay({ holds: onBoth(), takes }));
  const result = await lists.removeFromBlacklist(npub(ADMIN), npub(BOTH));
  assert.equal(result.error, "still-blocked");
  assert.equal(lists.canAccess(BOTH), false);
});

test("a no from the signer at the second list: nothing is sent", async () => {
  const holder = await relay({ holds: [editors, list("whitelist", [BOTH]), list("blacklist")] });
  const lists = await visit(holder);
  let asked = 0;
  signer(ADMIN_KEY, (event) => {
    if ((asked += 1) === 2) throw new Error("no");
    return finalizeEvent({ ...event }, ADMIN_KEY);
  });
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(BOTH))).error, "signature-failed");
  assert.equal(holder.holds.length, 3);
});

test("admins can't block themselves or each other, also before the lists were read", async () => {
  const holder = await relay({ holds: onBoth() });
  const lists = await visit(holder);
  assert.equal(lists.isAdminEditor(npub(MODERATOR)), false, "not read yet");
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(ADMIN))).error, "self");
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(MODERATOR))).error, "immutable");
  assert.equal((await lists.addToBlacklist(npub(MODERATOR), npub(MODERATOR))).error, "self");
  assert.equal((await lists.addToBlacklist(npub(MODERATOR), npub(ADMIN))).ok, false);
  assert.equal(holder.holds.length, 3);
});

test("an admin whom a list names as blocked stays in", async () => {
  const lists = await visit(await relay({ holds: [editors, list("blacklist", [ADMIN, MODERATOR])] }));
  await lists.refresh();
  assert.equal(lists.canAccess(ADMIN), true);
  assert.equal(lists.canAccess(MODERATOR), true);
});

test("a moderator's press: the button says beforehand that it doesn't count, and nothing is signed", async () => {
  const lists = await visit(await relay({ holds: [editors, list("whitelist", [BOTH]), list("blacklist")] }));
  await lists.refresh();
  signer(MODERATOR_KEY, () => assert.fail("nothing to sign"));
  for (const press of ["addToBlacklist", "addToWhitelist", "removeFromWhitelist", "removeFromBlacklist"]) {
    assert.deepEqual((await lists[press](npub(MODERATOR), npub(BOTH))).error, "not-counted");
  }
  assert.equal((await lists.addToEventBlacklist(npub(MODERATOR), "e".repeat(64))).error, "not-counted");
  assert.match(describeListProblem("not-counted"), /unchanged.*site's owner/);

  const words = () => [...createVideoMoreMenuPanel({ document: page, video: { id: "one", pubkey: BOTH }, canManageBlacklist: true })
    .querySelectorAll('[data-variant="critical"]')].map((button) => button.textContent).filter((text) => /Blacklist|this video/.test(text));
  const page = new JSDOM("").window.document;
  setCurrentUserNpub(npub(MODERATOR));
  assert.deepEqual(words(), ["Blacklist creator (site owner only)", "Block this video (site owner only)"]);
  setCurrentUserNpub(npub(ADMIN));
  assert.deepEqual(words(), ["Blacklist creator", "Block this video"]);
  setCurrentUserNpub(null);
});

test("approving somebody who is blocked asks for the unblocking first", async () => {
  const holder = await relay({ holds: [editors, list("whitelist", [APPROVED]), list("blacklist", [BOTH])] });
  const lists = await visit(holder);
  const result = await lists.addToWhitelist(npub(ADMIN), npub(BOTH));
  assert.equal(result.error, "blocked");
  assert.match(describeListProblem("blocked"), /Unblock it first/);
  assert.equal(holder.holds.length, 3);
});

test("the lists can't be read: nothing is sent", { timeout: 60000 }, async () => {
  const holder = await relay();
  const lists = await visit(holder, await relay({ opens: null }));
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(BOTH))).error, "lists-unread");
  assert.equal(holder.holds.length, 0);
});

test("a new site without any list can begin with a block", async () => {
  const lists = await visit(await relay());
  assert.equal((await lists.addToBlacklist(npub(ADMIN), npub(BOTH))).ok, true);
  assert.equal(lists.canAccess(BOTH), false);
});

test("other people's lists hide nobody whom this site has approved, its own list does", async () => {
  const sources = list("community:blacklist:sources", [], {
    tags: [["a", `30000:${CURATOR}:bitvid:admin:community:blacklist:one`]],
  });
  const theirs = list("community:blacklist:one", [BOTH, APPROVED], { by: CURATOR_KEY });
  const lists = await visit(await relay({ holds: [...onBoth(), sources, theirs] }));
  await lists.refresh();
  assertBlocked(lists);
});

test("the words after a press say what holds", () => {
  assert.match(describeListChange("blacklist", "add", { wasApproved: true }), /taken off the whitelist/);
  assert.doesNotMatch(describeListChange("blacklist", "add"), /whitelist/);
  assert.match(describeListChange("blacklist", "remove", { whitelistMode: true }), /not on the whitelist.*stay hidden/);
  assert.match(describeListChange("blacklist", "remove"), /can be shown again/);
});

test("nothing left this machine", () => {
  assert.deepEqual(refused, []);
});
