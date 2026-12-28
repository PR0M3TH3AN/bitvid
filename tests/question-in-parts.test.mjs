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
  server.ids = [];
  server.on("connection", (socket) => socket.on("message", (message) => {
    const [type, id, ...filters] = JSON.parse(message);
    if (type !== "REQ") return;
    server.questions.push(filters.length);
    server.ids.push(id);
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
async function until(isSo) {
  for (let i = 0; !isSo(); i += 1) {
    assert.ok(i < 300, "didn't happen within three seconds");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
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

test("one relay stays silent: what the quick one has comes at once, the wait still ends", async () => {
  const quick = await relay([note(1, "one"), note(5, "five")]);
  const silent = await relay([note(7, "seven")], { answersAfter: 300, isSilent: true });
  const pool = newPool();
  const began = performance.now();
  const came = [];
  const sub = pool.sub([quick.url, silent.url], PARTS);
  sub.on("event", ({ content }) => came.push([content, performance.now() - began]));
  const [found, took] = await timed(pool.list([quick.url, silent.url], PARTS));
  sub.unsub();
  assert.deepEqual(found, ["five", "one", "seven"]);
  // 4.4 seconds, like every question with one part.
  assert.ok(took > 4000 && took < 6000, `${Math.round(took)} ms`);
  assert.deepEqual(came.map(([content]) => content).sort(), ["five", "one", "seven"]);
  for (const [content, at] of came) assert.ok(at < 2000, `${content} after ${Math.round(at)} ms`);
});

test("the same question sent twice: both end, and each has everything once", async () => {
  const held = [note(1, "one"), note(5, "five"), note(7, "seven")];
  const first = await relay(held);
  const second = await relay(held, { answersAfter: 200 });
  const pool = newPool();
  const ask = () => timed(pool.list([first.url, second.url], PARTS));
  for (const [found, took] of await Promise.all([ask(), ask()])) {
    assert.deepEqual(found, ["five", "one", "seven"]);
    assert.ok(took < 3000, `${Math.round(took)} ms`);
  }
  assert.deepEqual([first.server.questions, second.server.questions], [[3, 3], [3, 3]]);
});

test("closed by the page before the answer: nothing comes any more, and the next question ends", async () => {
  const { url, server } = await relay([note(1, "one")], { answersAfter: 300 });
  const pool = newPool();
  const said = [];
  const sub = pool.sub([url], PARTS);
  for (const what of ["event", "eose", "close"]) sub.on(what, () => said.push(what));
  await until(() => server.questions.length);
  sub.unsub();
  sub.unsub();
  const [found, took] = await timed(pool.list([url], PARTS));
  assert.deepEqual([found, said], [["one"], []]);
  assert.ok(took < 3000, `${Math.round(took)} ms`);
});

test("a question that stays open says once that the relays have answered, and goes on", async () => {
  const { url, server } = await relay([note(1, "one")]);
  const said = [];
  const sub = newPool().sub([url], PARTS);
  sub.on("event", ({ content }) => said.push(content));
  sub.on("eose", () => said.push("answered"));
  await until(() => said.length === 2);
  const [socket] = server.clients;
  socket.send(JSON.stringify(["EVENT", server.ids[0], note(5, "later")]));
  await until(() => said.length === 3);
  sub.unsub();
  assert.deepEqual(said, ["one", "answered", "later"]);
});
