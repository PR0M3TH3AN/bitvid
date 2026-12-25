// A film or picture leaves the person's storage only when a relay has taken the
// edit or the delete, and nothing else of theirs uses the same file.
import "./test-helpers/setup-localstorage.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { default: EditModalController } = await import("../js/ui/editModalController.js");
const { default: r2Service } = await import("../js/services/r2Service.js");
const { default: blossomService } = await import("../js/services/blossomService.js");
const { attachRelayPublishSummary } = await import("../js/nostrPublish.js");
const { setActiveSigner } = await import("../js/nostrClientRegistry.js");
const { removeFilesAfterDelete, FILE_NOTES } = await import("../js/app/filesAfterDelete.js");

const ME = "a".repeat(64);
const BASE = "https://files.example";
const FILM = `${BASE}/u/me/hash/film.mp4`;
const NEW_FILM = `${BASE}/u/me/other/film.mp4`;
const PICTURE = `https://blossom.example/${"b".repeat(64)}.jpg`;
const NEW_PICTURE = `https://blossom.example/${"c".repeat(64)}.jpg`;

const entry = (root, at, content, { kind = 30078, tags = [] } = {}) => ({
  id: `${root}-${at}`,
  kind,
  pubkey: ME,
  created_at: at,
  tags: [["t", "video"], ["d", root], ...tags],
  content: JSON.stringify({ version: 3, videoRootId: root, deleted: false, ...content }),
});
const profile = (content) => ({ id: "me", kind: 0, pubkey: ME, created_at: 1, tags: [], content: JSON.stringify(content) });

/** Each relay is a list of entries, or "silent". `own` is what the page holds. */
function makeClient({ relays, own = [] }) {
  const urls = relays.map((_, index) => `wss://relay-${index}.example`);
  return {
    allEvents: new Map(own.map((video) => [video.id, video])),
    getDeletePublishRelays: () => urls,
    pool: {
      ensureRelay: async (url) => {
        const held = relays[urls.indexOf(url)];
        if (held === "silent") throw new Error("unreachable");
        return {
          subscribe(filters, { onevent, oneose }) {
            const kinds = new Set(filters.flatMap((filter) => filter.kinds));
            held.filter(({ kind }) => kinds.has(kind)).forEach((event) => onevent(event));
            oneose();
            return { close() {} };
          },
        };
      },
    },
  };
}

let removed;
beforeEach(() => {
  removed = [];
  setActiveSigner({ type: "nsec", pubkey: ME, signEvent: async (draft) => draft });
  r2Service.resolveConnection = async () => ({ publicBaseUrl: BASE });
  r2Service.deleteVideoStorage = async ({ videos }) => {
    removed.push(...videos.map(({ url, thumbnail }) => url || thumbnail));
    return { deleted: ["x"], failed: [], skipped: false, reason: "" };
  };
  blossomService.deleteByUrl = async ({ url }) => {
    removed.push(`blossom:${url}`);
    return { deleted: ["x"] };
  };
});

async function edit({ before, after, accepted = 1, ...world }) {
  const said = [];
  const edited = { id: "edited" };
  attachRelayPublishSummary(edited, {
    accepted: Array.from({ length: accepted }, (_, i) => ({ url: `wss://${i}` })),
    failed: accepted ? [] : [{ url: "wss://x" }],
    unconfirmed: !accepted,
  });
  const controller = new EditModalController({
    services: { nostrService: { nostrClient: makeClient(world), handleEditVideoSubmit: async () => edited } },
    state: { getPubkey: () => ME },
    ui: {
      getEditModal: () => ({ setSubmitState() {}, close() {} }),
      showError: (message) => said.push(`error: ${message}`),
      showSuccess: (message) => said.push(message),
    },
    callbacks: { forceRefreshAllProfiles() {} },
    helpers: {},
  });
  await controller.handleSubmit({
    detail: { originalEvent: { id: "one-10", pubkey: ME, videoRootId: "one" }, updatedData: { urlEdited: true, ...after }, video: before },
  });
  return said;
}

const newFilm = { before: { url: FILM }, after: { url: NEW_FILM } };
const newPicture = { before: { thumbnail: PICTURE }, after: { thumbnail: NEW_PICTURE } };
const old = entry("one", 10, { url: FILM, thumbnail: PICTURE });
const now = entry("one", 20, { url: NEW_FILM, thumbnail: NEW_PICTURE });

test("a replaced file that nothing uses any more is removed", async () => {
  // The second relay still holds the version before the edit.
  await edit({ ...newFilm, relays: [[now], [old]], own: [{ id: "x", pubkey: ME, created_at: 20, tags: now.tags, url: NEW_FILM }] });
  await edit({ ...newPicture, relays: [[old, now]] });
  assert.deepEqual(removed, [FILM, PICTURE, `blossom:${PICTURE}`]);
});

test("no relay has taken the edit: the old file stays, and the page says so", async () => {
  const said = await edit({ ...newFilm, accepted: 0, relays: [[now]] });
  assert.deepEqual(removed, []);
  assert.match(said[0], /no relay has confirmed/);
});

test("another video that uses the film or the picture keeps it", async () => {
  await edit({ ...newFilm, relays: [[now, entry("two", 5, { url: FILM })]] });
  await edit({ ...newPicture, relays: [[now], [entry("two", 5, { thumbnail: PICTURE })]] });
  assert.deepEqual(removed, []);
});

test("so do a magnet link, a media tag, another ending of the picture, and the person's profile", async () => {
  const uses = [
    [newFilm, entry("two", 5, { magnet: `magnet:?xt=urn:btih:1&ws=${encodeURIComponent(FILM)}` })],
    [newFilm, entry("two", 5, { magnet: `magnet:?xt=urn:btih:1&xs=${encodeURIComponent(FILM.replace(".mp4", ".torrent"))}` })],
    [newFilm, entry("two", 5, {}, { tags: [["imeta", `url ${FILM}`]] })],
    [newPicture, entry("two", 5, { thumbnail: PICTURE.replace(".jpg", ".png") })],
    [newPicture, profile({ picture: PICTURE })],
  ];
  for (const [what, other] of uses) {
    await edit({ ...what, relays: [[now, other]] });
  }
  assert.deepEqual(removed, []);
});

test("the edited video itself may still use the old film as a second source", async () => {
  const both = entry("one", 20, { url: NEW_FILM, magnet: `magnet:?ws=${encodeURIComponent(FILM)}` });
  await edit({ ...newFilm, relays: [[both]] });
  assert.deepEqual(removed, []);
});

test("a video only this page knows keeps the file too", async () => {
  await edit({ ...newFilm, relays: [[now]], own: [{ id: "two", pubkey: ME, created_at: 5, tags: [["d", "two"]], url: FILM }] });
  assert.deepEqual(removed, []);
});

test("what no longer uses it doesn't keep it: a deleted video, an older version, somebody else's", async () => {
  await edit({
    ...newFilm,
    relays: [[
      now,
      entry("two", 5, { url: FILM }),
      entry("two", 6, { url: FILM, deleted: true }),
      entry("three", 5, { url: FILM }),
      entry("three", 6, { url: `${BASE}/u/me/third/film.mp4` }),
      { ...entry("four", 5, { url: FILM }), pubkey: "f".repeat(64) },
    ]],
  });
  assert.deepEqual(removed, [FILM]);
});

test("one of the person's relays doesn't answer: the file stays", async () => {
  await edit({ ...newFilm, relays: [[now], "silent"] });
  assert.deepEqual(removed, []);
});

const wipe = ({ confirmed = true, video = { url: FILM, thumbnail: "" }, ...world }) =>
  removeFilesAfterDelete({
    client: makeClient(world),
    video,
    pubkey: ME,
    detail: { videoRootId: "one", result: { confirmed, reverts: [{ targetId: "one-10" }] } },
  });

test("Delete All takes the film along, also while a relay still shows the deleted video", async () => {
  assert.equal(await wipe({ relays: [[old]] }), "");
  assert.deepEqual(removed, [FILM]);
});

test("Delete All leaves a file alone that another video uses, or while it can't tell, and says so", async () => {
  assert.equal(await wipe({ relays: [[entry("two", 5, { url: FILM })]] }), FILE_NOTES.shared);
  assert.equal(await wipe({ relays: ["silent"] }), FILE_NOTES.unsure);
  assert.equal(await wipe({ relays: [[]], confirmed: false }), "", "the video is still up");
  assert.deepEqual(removed, []);
});

test("Delete All says nothing about a film that isn't in the person's storage", async () => {
  assert.equal(await wipe({ relays: ["silent"], video: { url: "https://elsewhere.example/a.mp4" } }), "");
  assert.deepEqual(removed, []);
});

test("Delete All tells about locked storage", async () => {
  r2Service.deleteVideoStorage = async () => ({ skipped: true, reason: "storage-locked", deleted: [] });
  assert.equal(await wipe({ relays: [[]] }), FILE_NOTES.locked);
});
