// A relay that takes a video and never answers hasn't refused it. These tests use
// the page's own Nostr library against a relay on this machine, so that the
// library's real words decide, not ours.
import "./test-helpers/setup-localstorage.mjs";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { JSDOM } from "jsdom";
import * as NostrTools from "nostr-tools";
import { WebSocket, WebSocketServer } from "ws";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM("<!DOCTYPE html><body></body>", { url: "http://localhost/" });
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "CustomEvent", "Event", "DOMParser", "Node", "MutationObserver"]) {
  globalThis[name] = window[name];
}
globalThis.WebSocket = WebSocket;
window.NostrTools = NostrTools;
// The page loads its library as a plain script, so it is read as one here.
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const { SimplePool } = new Function(`${script}\nreturn NostrTools;`)();
const { Application } = await import("../js/app.js");
const { nostrClient } = await import("../js/nostrClientFacade.js");
const { setActiveSigner } = await import("../js/nostr/client.js");
const { NostrService } = await import("../js/services/nostrService.js");
const { default: EditModalController } = await import("../js/ui/editModalController.js");

const SENT = "Sent, but no relay has confirmed it yet.";
const secret = NostrTools.generateSecretKey();
const ME = NostrTools.getPublicKey(secret);

let answer; // (event) => [taken, reason], or null for silence
let got = [];
let held = null; // the video as the relay still gives it out
const relay = new WebSocketServer({ port: 0, host: "127.0.0.1" });
await new Promise((resolve) => relay.once("listening", resolve));
relay.on("connection", (socket) =>
  socket.on("message", (message) => {
    const [type, event, ...filters] = JSON.parse(message);
    if (type === "REQ") {
      if (held && NostrTools.matchFilters(filters, held)) socket.send(JSON.stringify(["EVENT", event, held]));
      return socket.send(JSON.stringify(["EOSE", event]));
    }
    if (type !== "EVENT") return undefined;
    got.push(event);
    const said = answer(event);
    return said && socket.send(JSON.stringify(["OK", event.id, ...said]));
  }),
);
// Takes the connection and never becomes a relay.
const unopened = [];
const neverOpens = createServer((socket) => unopened.push(socket));
await new Promise((resolve) => neverOpens.listen(0, "127.0.0.1", resolve));
const RELAY = `ws://127.0.0.1:${relay.address().port}`;
const NEVER_OPENS = `ws://127.0.0.1:${neverOpens.address().port}`;
const pools = [];
after(() => {
  pools.forEach((pool) => pool.close([RELAY, NEVER_OPENS]));
  relay.clients.forEach((socket) => socket.terminate());
  relay.close();
  unopened.forEach((socket) => socket.destroy());
  neverOpens.close();
});

let service;
beforeEach(() => {
  got = [];
  held = null;
  for (const known of ["allEvents", "activeMap", "tombstones"]) nostrClient[known].clear();
  Object.assign(nostrClient, {
    pool: new SimplePool(), relays: [RELAY], readRelays: [RELAY], writeRelays: [RELAY], pubkey: ME, saveLocalData() {},
  });
  pools.push(nostrClient.pool);
  nostrClient.pool.list = async () => [];
  setActiveSigner({ type: "nsec", pubkey: ME, canSign: () => true, signEvent: async (event) => NostrTools.finalizeEvent(event, secret) });
  service = new NostrService({ logger: () => {} });
  service.nostrClient = nostrClient;
});

const page = () => {
  const said = [];
  return {
    said,
    pubkey: ME,
    nostrService: service,
    deleteModal: { setBusy() {}, close() {} },
    showStatus: (message) => message && said.push(message),
    showSuccess: (message) => said.push(message),
    showError: (message) => message && said.push(`error: ${message}`),
    forceRefreshAllProfiles() {},
    refreshAllVideoGrids: async () => {},
  };
};

async function upload() {
  const app = page();
  await Application.prototype.publishVideoNote.call(app, {
    legacyFormData: { title: "Clip", url: "https://files.example/clip.mp4", mode: "live" },
  });
  return [...new Set(app.said)];
}

function existing({ isHeld = true } = {}) {
  const note = NostrTools.finalizeEvent({
    kind: 30078,
    created_at: Math.floor(Date.now() / 1000) - 100,
    tags: [["t", "video"], ["d", "one"]],
    content: JSON.stringify({ version: 3, videoRootId: "one", title: "Clip", url: "https://files.example/clip.mp4", mode: "live", deleted: false, isPrivate: false }),
  }, secret);
  held = isHeld ? note : null;
  return service.ingestLocalVideoEvent(note) || nostrClient.allEvents.get(note.id);
}

async function edit() {
  const { said, showSuccess, showError } = page();
  const video = existing();
  const controller = new EditModalController({
    services: { nostrService: service },
    state: { getPubkey: () => ME },
    ui: { getEditModal: () => ({ setSubmitState() {}, close() {} }), showSuccess: (m) => { said.push(m); showSuccess(m); }, showError: (m) => { said.push(`error: ${m}`); showError(m); } },
    callbacks: { forceRefreshAllProfiles() {} },
  });
  await controller.handleSubmit({
    detail: { video, originalEvent: video, updatedData: { title: "Clip, better", url: video.url, version: 3, mode: "live" } },
  });
  return [...new Set(said)];
}

async function remove(options) {
  const app = page();
  const video = existing(options);
  await Application.prototype.handleDeleteModalConfirm.call(app, { detail: { video } });
  return app.said.filter((message) => message !== "Deleting. Please wait.");
}

const steps = { upload, edit, delete: remove };

test("delete: both relays say no to every part of it", async (t) => {
  const second = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  t.after(() => {
    second.clients.forEach((socket) => socket.terminate());
    second.close();
  });
  await new Promise((resolve) => second.once("listening", resolve));
  relay.listeners("connection").forEach((listener) => second.on("connection", listener));
  const url = `ws://127.0.0.1:${second.address().port}`;
  nostrClient.relays = nostrClient.writeRelays = [RELAY, url];
  answer = () => [false, "blocked: not here"];
  const names = [RELAY, url].map((address) => address.slice("ws://".length)).join(", ");
  assert.deepEqual(await remove(), [`Not deleted. 2 refused: ${names}. Your video may stay up there.`]);
  assert.ok(!nostrClient.allEvents.get(held.id).deleted, "it stays in sight");
});

test("delete: the relay says no, and doesn't have the video either", async () => {
  answer = () => [false, "blocked: not here"];
  const video = existing({ isHeld: false });
  const { result } = await service.handleFullDeleteVideo({ videoRootId: "one", video, pubkey: ME, confirm: false });
  assert.deepEqual(result.places.map(({ state }) => state), ["gone"]);
  assert.equal(result.confirmed, false, "no relay took the deletion, so its file stays");
});

test("delete: one relay stays silent, the other one refuses after a while and never had the video", async (t) => {
  const second = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  t.after(() => {
    second.clients.forEach((socket) => socket.terminate());
    second.close();
  });
  await new Promise((resolve) => second.once("listening", resolve));
  let isSlow = true;
  second.on("connection", (socket) => socket.on("message", (data) => {
    const [type, event] = JSON.parse(data);
    if (type === "EVENT" && isSlow) {
      isSlow = event.kind !== 5; // silent up to the first request
      return;
    }
    socket.send(JSON.stringify(type === "EVENT" ? ["OK", event.id, false, "blocked: not here"] : ["EOSE", event]));
  }));
  const url = `ws://127.0.0.1:${second.address().port}`;
  nostrClient.relays = nostrClient.writeRelays = [RELAY, url];
  answer = () => null;
  const video = existing();
  const { result } = await service.handleFullDeleteVideo({ videoRootId: "one", video, pubkey: ME, confirm: false });
  assert.deepEqual(result.places.map(({ state }) => state), ["waiting", "gone"]);
  assert.equal(result.confirmed, false, "so its file stays");
  assert.ok(!nostrClient.allEvents.get(video.id).deleted, "and it stays in sight");
  nostrClient.pool.close([url]);
});

for (const [name, run] of Object.entries(steps)) {
  test(`${name}: the relay takes it and never answers`, async () => {
    answer = () => null;
    const said = await run();
    assert.ok(got.length, "the relay has it");
    assert.equal(said.length, 1, said.join(" | "));
    assert.ok(said[0].startsWith(name === "delete" ? "Not deleted yet. No answer so far from: " : SENT), said[0]);
    assert.doesNotMatch(said[0], /fail|error|success/i);
  });

  test(`${name}: the relay refuses it, or was never reached`, async () => {
    answer = () => [false, "blocked: not here"];
    assert.match((await run()).join(), name === "delete" ? /^Not deleted\. 1 refused: / : /^error: Failed/);

    got = [];
    nostrClient.relays = nostrClient.writeRelays = [NEVER_OPENS];
    assert.match((await run()).join(), name === "delete" ? /^Not deleted yet\. No answer so far from: / : /^error: Failed/);
    assert.equal(got.length, 0);
  });
}
