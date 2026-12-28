// "My Videos" offers a file as unused only when nothing of the person's names
// it: on every one of their relays, not only among the videos the page loaded.
import "./test-helpers/setup-localstorage.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM("<!DOCTYPE html><body></body>", { url: "http://localhost/" });
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement"]) {
  globalThis[name] = window[name];
}
// Browsers have this; jsdom doesn't.
globalThis.CSS ??= { escape: (text) => text };
const { MyVideosController } = await import("../js/ui/profileModal/MyVideosController.js");
const { nostrClient } = await import("../js/nostrClientFacade.js");
const page = await readFile(new URL("../components/profile-modal.html", import.meta.url), "utf8");

const ME = "a".repeat(64);
const BASE = "https://files.example";
const FILM = "u/me/two/film.mp4";
const UNUSED = ["u/me/old/film.mp4", "u/me/old/film.torrent"];
const HOUR = 60 * 60 * 1000;
const LONG_AGO = Date.now() - 30 * 24 * HOUR;
const SAFE =
  /^Files in your storage that nothing on bitvid uses\. You can delete them to make room\.$/;
const UNSURE =
  "bitvid couldn't check everything, so some of these may still be in use. Try again in a bit.";

const entry = (content, kind = 30078) => ({
  id: JSON.stringify(content),
  kind,
  pubkey: ME,
  created_at: 5,
  tags: [["t", "video"], ["d", "two"]],
  content: JSON.stringify({ videoRootId: "two", ...content }),
});

let answer;
beforeEach(() => {
  document.body.innerHTML = page;
  nostrClient.allEvents.clear();
  nostrClient.getDeletePublishRelays = () => ["wss://one.example", "wss://two.example"];
});

/** `relays`: what each of the two holds, or "silent". */
function makePane({ relays, keys = [...UNUSED, FILM], base = BASE, putAt = {} }) {
  answer = Promise.resolve();
  nostrClient.pool = {
    ensureRelay: async (url) => {
      await answer;
      const held = relays[url.includes("one") ? 0 : 1];
      if (held === "silent") throw new Error("unreachable");
      return {
        subscribe(filters, { onevent, oneose }) {
          held.filter(({ kind }) => filters.some(({ kinds }) => kinds.includes(kind))).forEach(onevent);
          oneose();
          return { close() {} };
        },
      };
    },
  };
  const pane = new MyVideosController({
    services: {
      r2Service: {
        resolveConnection: async () => ({ publicBaseUrl: base }),
        listVideoStorageObjects: async () => ({
          ok: true,
          keys,
          files: keys.map((key) => ({ key, putAt: key in putAt ? putAt[key] : LONG_AGO })),
        }),
      },
    },
    normalizeHexPubkey: (value) => value,
    getActivePubkey: () => ME,
    safeEncodeNpub: () => "npub1me",
  });
  pane.cacheDomReferences();
  return pane;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
function shown() {
  const section = document.getElementById("profileMyVideosOrphans");
  if (section.classList.contains("hidden")) {
    return null;
  }
  return {
    files: [...section.querySelectorAll("li span")].map((label) => label.textContent),
    note: section.querySelector("p").textContent.trim(),
    deleteAll: !document.getElementById("profileMyVideosOrphanDeleteAll").classList.contains("hidden"),
  };
}
async function offered(world) {
  await makePane(world).populate();
  await settle();
  return shown();
}

test("a film, a magnet link's film and the profile picture on any relay are never offered", async () => {
  const uses = [
    entry({ url: `${BASE}/${FILM}` }),
    entry({ magnet: `magnet:?xt=urn:btih:1&ws=${encodeURIComponent(`${BASE}/${FILM}`)}` }),
    entry({ picture: `${BASE}/${FILM}` }, 0),
  ];
  for (const use of uses) {
    const { files, note, deleteAll } = await offered({ relays: [[], [use]], base: `${BASE}/` });
    assert.deepEqual(files, UNUSED);
    assert.match(note, SAFE);
    assert.equal(deleteAll, true);
  }
});

test("a relay that doesn't answer: the page says so, and there is no Delete all", async () => {
  const { files, note, deleteAll } = await offered({ relays: [[], "silent"] });
  assert.deepEqual(files, [...UNUSED, FILM]);
  assert.equal(note, UNSURE);
  assert.equal(deleteAll, false);
});

test("what another relay names is left out then, too", async () => {
  const { files } = await offered({ relays: [[entry({ url: `${BASE}/${FILM}` })], "silent"] });
  assert.deepEqual(files, UNUSED);
});

test("the storage's address has changed since, or isn't known: the film still counts", async () => {
  const old = entry({ url: `https://pub-1234.r2.dev/${FILM}` });
  for (const base of [BASE, ""]) {
    const { files, note, deleteAll } = await offered({ relays: [[old], []], base });
    assert.deepEqual(files, UNUSED);
    assert.match(note, SAFE);
    assert.equal(deleteAll, true);
  }
});

test("a file put there in the last 24 hours isn't offered: its video may not be out yet", async () => {
  const [film, torrent] = UNUSED;
  const keys = [film, torrent, FILM];
  const after = (hours) => ({ [FILM]: Date.now() - hours * HOUR });
  assert.deepEqual((await offered({ relays: [[], []], keys, putAt: after(23) })).files, UNUSED);
  assert.deepEqual((await offered({ relays: [[], []], keys, putAt: after(25) })).files, keys);
  assert.equal(await offered({ relays: [[], []], keys: [FILM], putAt: after(0) }), null);
});

test("the storage gives no date: the page isn't sure", async () => {
  const { files, note, deleteAll } = await offered({ relays: [[], []], putAt: { [FILM]: null } });
  assert.deepEqual(files, [...UNUSED, FILM]);
  assert.equal(note, UNSURE);
  assert.equal(deleteAll, false);
});

test("a file is shown without the person's own long key", async () => {
  const key = "u/npub1abc/0a1b/film.mp4";
  assert.deepEqual((await offered({ relays: [[], []], keys: [key] })).files, ["0a1b/film.mp4"]);
});

test("an entry nobody can read: the page says so, and there is no Delete all", async () => {
  const sealed = { ...entry({}), content: "AZ3k9x==?iv=q1" };
  const { note, deleteAll } = await offered({ relays: [[sealed], []] });
  assert.equal(note, UNSURE);
  assert.equal(deleteAll, false);
});

test("nothing is offered while the check runs, and an earlier check doesn't count", async () => {
  const pane = makePane({ relays: [[], []] });
  await pane.populate();
  await settle();
  assert.ok(shown());

  let release;
  answer = new Promise((resolve) => {
    release = resolve;
  });
  await pane.populate();
  await settle();
  assert.equal(shown(), null, "the old list is gone while the relays are asked again");
  pane.getPubkey = () => "";
  await pane.populate();
  release();
  await settle();
  assert.equal(shown(), null, "signed out in the meantime");
});

test("the pane loads all of the person's videos, not only the newest page", async () => {
  const { NostrService } = await import("../js/services/nostrService.js");
  const service = new NostrService({ logger: () => {} });
  const many = Array.from({ length: 12 }, (_, i) => ({
    ...entry({ title: `Video ${i}`, videoRootId: `v${i}`, url: `${BASE}/u/me/${i}/film.mp4`, version: 3 }),
    id: `id${i}`,
    created_at: 100 + i,
    tags: [["t", "video"], ["d", `v${i}`]],
  }));
  const pane = makePane({ relays: [[], []] });
  nostrClient.relays = ["wss://one.example"];
  nostrClient.saveLocalData = () => {};
  service.nostrClient = nostrClient;
  // A relay that never gives more than five at once.
  nostrClient.pool.list = async (_urls, [{ until = Infinity }]) =>
    many.filter(({ created_at }) => created_at <= until).reverse().slice(0, 5);
  pane.mainController.services.nostrService = service;

  await pane.populate({ forceFetch: true });
  await settle();
  assert.equal(document.querySelectorAll("#profileMyVideosList > li").length, 12);

  // Everywhere else one page stays enough.
  nostrClient.allEvents.clear();
  await service.fetchVideosByAuthors([ME]);
  assert.equal(nostrClient.allEvents.size, 5);
});

test("a list that can't be had is said, and never looks like an empty one", async () => {
  const SAID = "bitvid couldn't show the files in your storage. Try again in a bit.";
  const pane = makePane({ relays: [[], []] });
  const { r2Service } = pane.mainController.services;
  const works = r2Service.listVideoStorageObjects;
  const ask = async (list) => {
    r2Service.listVideoStorageObjects = list;
    await pane.populate();
    await settle();
    return shown();
  };
  const failed = { files: [], note: SAID, deleteAll: false };
  assert.deepEqual(await ask(async () => ({ ok: false, reason: "list-error", keys: [] })), failed);
  assert.deepEqual(await ask(async () => ({ ok: false, reason: "client-error", keys: [] })), failed);
  assert.deepEqual(await ask(async () => { throw new Error("offline"); }), failed);
  assert.deepEqual((await ask(works)).files, [...UNUSED, FILM]);
  // No storage of their own, or a locked one, is no failure.
  assert.equal(await ask(async () => ({ ok: false, reason: "no-connection", keys: [] })), null);
  assert.equal(await ask(async () => ({ ok: false, reason: "storage-locked", keys: [] })), null);
});
