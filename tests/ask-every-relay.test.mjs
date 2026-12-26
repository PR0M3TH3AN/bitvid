// Scenario (SCN-ask-every-relay):
//   Given somebody with many relays,
//   When each of them is asked before a save,
//   Then only eight are asked at once, and each one has its own time to answer.
import "./test-helpers/only-this-machine.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { refused } from "./test-helpers/only-this-machine.mjs";
import { askEveryRelay } from "../js/nostr/askEveryRelay.js";

const settled = () => new Promise((resolve) => setImmediate(resolve));
const names = (count) => Array.from({ length: count }, (_, index) => `wss://r${index}.example`);

function makePool(connected = []) {
  const asked = new Map();
  let most = 0;
  return {
    asked,
    most: () => most,
    listConnectionStatus: () => new Map(connected.map((url) => [`${url}/`, true])),
    ensureRelay: async (url) => ({
      subscribe(_filters, handlers) {
        asked.set(url, handlers);
        most = Math.max(most, asked.size - [...asked.values()].filter((h) => h.over).length);
        return { close: () => (handlers.over = true) };
      },
    }),
  };
}

test("never more than eight at once, and all are asked in the end", async () => {
  const pool = makePool();
  const relays = names(20);
  const answers = askEveryRelay(pool, relays, [{}]);
  for (let round = 0; round < 20; round += 1) {
    await settled();
    [...pool.asked.values()].find((handlers) => !handlers.over)?.oneose();
  }
  const got = await answers;
  assert.equal(pool.most(), 8);
  assert.deepEqual(got.map(({ url }) => url), relays, "in the order they were given");
  assert.ok(got.every(({ answered }) => answered));
});

test("a relay asked after the first find still has its own time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pool = makePool();
  const relays = names(9);
  const answers = askEveryRelay(pool, relays, [{}]);
  await settled();
  pool.asked.get(relays[0]).onevent({ id: "a" });
  t.mock.timers.tick(1500); // the first eight are over
  await settled();
  await settled();
  t.mock.timers.tick(1400);
  pool.asked.get(relays[8]).onevent({ id: "b" });
  pool.asked.get(relays[8]).oneose();
  const got = await answers;
  assert.deepEqual(got[8], { url: relays[8], answered: true, events: [{ id: "b" }] });
  assert.equal(got[1].answered, false);
});

test("nobody answers: each one is silent after its own time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pool = makePool();
  let got = null;
  void askEveryRelay(pool, names(9), [{}]).then((answers) => (got = answers));
  await settled();
  t.mock.timers.tick(8000);
  await settled();
  await settled();
  assert.equal(got, null);
  t.mock.timers.tick(8000);
  await settled();
  await settled();
  assert.deepEqual(got.map(({ answered }) => answered), Array(9).fill(false));
});

test("relays that are connected already are asked first", async () => {
  const relays = names(12);
  const pool = makePool([relays[11]]);
  void askEveryRelay(pool, relays, [{}]);
  await settled();
  assert.equal([...pool.asked.keys()][0], relays[11]);
  assert.equal(pool.asked.size, 8);
  assert.deepEqual(refused, [], "nothing left this machine");
});
