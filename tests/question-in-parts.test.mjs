// A question to the relays may have several parts. It is over when every relay
// has answered, not when a time limit runs out. Relays on this machine.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/setup-localstorage.mjs";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { WebSocket, WebSocketServer } from "ws";

globalThis.window ??= globalThis;
globalThis.WebSocket = WebSocket;
const script = await readFile(new URL("../vendor/nostr-tools.bundle.min.js", import.meta.url), "utf8");
const library = new Function(`${script}\nreturn NostrTools;`)();
const { shimLegacySimplePoolMethods } = await import("../js/nostr/toolkit.js");

const KEY = library.generateSecretKey();
const note = (kind, content) => library.finalizeEvent({ kind, content, tags: [], created_at: 1_700_000_000 }, KEY);
const servers = [];
async function relay(holds, { answersAfter = 0, isSilent = false } = {}) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  servers.push(server);
  server.questions = [];
  server.on("connection", (socket) => socket.on("message", (message) => {
    const [type, id, ...filters] = JSON.parse(message);
    if (type !== "REQ") return;
    server.questions.push(filters.length);
    setTimeout(() => {
      for (const event of holds) {
        if (library.matchFilters(filters, event)) socket.send(JSON.stringify(["EVENT", id, event]));
      }
      if (!isSilent) socket.send(JSON.stringify(["EOSE", id]));
    }, answersAfter);
  }));
  return { url: `ws://127.0.0.1:${server.address().port}`, server };
}
const pools = [];
function newPool() {
  const pool = shimLegacySimplePoolMethods(new library.SimplePool());
  pools.push(pool);
  return pool;
}
after(() => {
  pools.forEach((pool) => pool.destroy?.());
  servers.forEach((server) => {
    server.clients.forEach((socket) => socket.terminate());
    server.close();
  });
  assert.deepEqual(refused, [], "nothing left this machine");
});
const PARTS = [{ kinds: [1] }, { kinds: [5] }, { kinds: [7] }];
const contents = (events) => events.map(({ content }) => content).sort();
const timed = async (promise) => {
  const began = performance.now();
  return [contents(await promise), performance.now() - began];
};

test("three parts, two relays: over once both have answered, with everything both had", async () => {
  const quick = await relay([note(1, "one"), note(5, "five")]);
  const slow = await relay([note(7, "seven"), note(5, "another five"), note(9, "not asked for")], { answersAfter: 700 });
  const [found, took] = await timed(newPool().list([quick.url, slow.url], PARTS));
  assert.deepEqual(found, ["another five", "five", "one", "seven"]);
  assert.ok(took >= 650 && took < 3000, `${Math.round(took)} ms`);
  assert.deepEqual([quick.server.questions, slow.server.questions], [[3], [3]], "one question to each");
});

test("the same relay named twice counts once", async () => {
  const { url } = await relay([note(1, "one")]);
  const [found, took] = await timed(newPool().list([url, url], PARTS));
  assert.deepEqual(found, ["one"]);
  assert.ok(took < 3000, `${Math.round(took)} ms`);
});

test("one relay can't be reached: the other one's answer is enough", async () => {
  const { url } = await relay([note(5, "five")]);
  const [found, took] = await timed(newPool().list([url, "ws://127.0.0.1:9"], PARTS));
  assert.deepEqual(found, ["five"]);
  assert.ok(took < 3000, `${Math.round(took)} ms`);
});

test("a relay that never says it's done doesn't end the question at once", async () => {
  const quick = await relay([note(1, "one")]);
  const silent = await relay([note(7, "seven")], { answersAfter: 300, isSilent: true });
  const [found, took] = await timed(newPool().list([quick.url, silent.url], PARTS));
  assert.deepEqual(found, ["one", "seven"]);
  assert.ok(took > 1000, `${Math.round(took)} ms`);
});
