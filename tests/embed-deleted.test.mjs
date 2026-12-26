// The embed says that a video was deleted only when its author has deleted it.
// A relay on this machine, a made-up account.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { WebSocket, WebSocketServer } from "ws";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM('<!doctype html><p id="embedStatus"></p><video id="embedVideo"></video>', { url: "https://bitvid.example/embed.html" });
globalThis.window = window;
for (const name of ["document", "location", "HTMLElement", "HTMLVideoElement", "Element", "Node", "Event", "CustomEvent", "MutationObserver"]) {
  globalThis[name] = window[name];
}
const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
await new Promise((resolve) => server.once("listening", resolve));
globalThis.WebSocket = class extends WebSocket {
  constructor(url, ...rest) {
    super(`ws://127.0.0.1:${new URL(url).hostname === "relay-one.example" ? server.address().port : 9}`, ...rest);
    this.on("error", () => {});
  }
};
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
globalThis.NostrTools = window.NostrTools = library;
const { nostrClient } = await import("../js/nostrClientFacade.js");
(await import("../js/nostr/toolkit.js")).rememberNostrTools(library);

const RELAY = "wss://relay-one.example";
const KEY = library.generateSecretKey();
const entry = library.finalizeEvent({
  kind: 30078, created_at: Math.floor(Date.now() / 1000) - 100, tags: [["d", "one"], ["t", "video"]],
  content: '{"videoRootId":"one","deleted":true}',
}, KEY);
let holds = [];
server.on("connection", (connection) => connection.on("message", (message) => {
  const [type, id, ...filters] = JSON.parse(message);
  if (type !== "REQ") return;
  holds.filter((event) => library.matchFilters(filters, event)).forEach((event) => connection.send(JSON.stringify(["EVENT", id, event])));
  connection.send(JSON.stringify(["EOSE", id]));
}));
let passed = 0;
after(() => {
  // The embed's own timers go on, so this ends the process, with the right code.
  setTimeout(() => process.exit(passed === 2 && !refused.length ? 0 : 1), 50);
  assert.deepEqual(refused, [], "nothing left this machine");
});

let visits = 0;
async function shown(event) {
  holds = [event];
  Object.assign(nostrClient, { relays: [RELAY], readRelays: [RELAY], writeRelays: [RELAY] });
  const pointer = library.nip19.neventEncode({ id: event.id, relays: [RELAY] });
  window.history.replaceState(null, "", `/embed.html?pointer=${pointer}`);
  window.__bitvidEmbedStarted = false;
  const status = window.document.getElementById("embedStatus");
  status.textContent = "";
  await import(`../js/embed.js?visit=${(visits += 1)}`);
  for (let i = 0; i < 100 && /^$|Resolving/.test(status.textContent); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return status.textContent;
}

test("the author's own entry: the embed says so", async () => {
  assert.equal(await shown(entry), "This video was deleted by its author.");
  passed += 1;
});

test("another kind of event, or a changed one: it doesn't", async () => {
  for (const other of [
    { ...entry, id: "e".repeat(64), kind: 1 },
    { ...entry, id: "d".repeat(64), kind: 21 },
    { ...entry, id: "c".repeat(64) },
  ]) {
    const said = await shown(other);
    assert.ok(said);
    assert.notEqual(said, "This video was deleted by its author.");
  }
  passed += 1;
});
