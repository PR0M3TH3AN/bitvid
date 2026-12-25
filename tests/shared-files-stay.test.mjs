// A film or picture leaves the person's storage only when a relay has taken the
// edit or the delete, and nothing else of theirs uses the same file.
import "./test-helpers/setup-localstorage.mjs";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { default: EditModalController } = await import("../js/ui/editModalController.js");
const { default: r2Service } = await import("../js/services/r2Service.js");
const { default: blossomService } = await import("../js/services/blossomService.js");
const { default: storageService } = await import("../js/services/storageService.js");
const { removeUnusedFiles } = await import("../js/services/sharedFiles.js");
const { attachRelayPublishSummary } = await import("../js/nostrPublish.js");
const { setActiveSigner } = await import("../js/nostrClientRegistry.js");

const ME = "a".repeat(64);
const BASE = "https://files.example";
const FILM = `${BASE}/u/me/hash/film.mp4`;
const NEW_FILM = `${BASE}/u/me/other/film.mp4`;
const PICTURE = `${BASE}/u/me/uploads/picture-1.jpg`;
const NEW_PICTURE = `${BASE}/u/me/uploads/picture-2.jpg`;
const ON_BLOSSOM = `https://blossom.example/${"b".repeat(64)}.jpg`;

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
function makeClient({ relays, own = [], most = 500 }) {
  let asked = 0;
  const urls = relays.map((_, index) => `wss://relay-${index}.example`);
  return {
    allEvents: new Map(own.map((video) => [video.id, video])),
    getDeletePublishRelays: () => urls,
    pool: {
      ensureRelay: async (url) => {
        const held = relays[urls.indexOf(url)];
        asked += 1;
        if (held === "silent" || (held === "once" && asked > relays.length)) {
          throw new Error("unreachable");
        }
        return {
          subscribe(filters, { onevent, oneose }) {
            // Newest first, and never more than `most`, whatever was asked for.
            for (const { kinds, until = Infinity } of filters) {
              (held === "once" ? [now] : held)
                .filter((event) => kinds.includes(event.kind) && event.created_at <= until)
                .sort((one, other) => other.created_at - one.created_at)
                .slice(0, most)
                .forEach((event) => onevent(event));
            }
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
  storageService.isUnlocked = () => true;
  storageService.listConnections = async () => [];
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
  assert.deepEqual(removed, [FILM, PICTURE]);
});

test("a replaced file on a Blossom server always stays: other apps may show it too", async () => {
  await edit({ before: { thumbnail: ON_BLOSSOM }, after: { thumbnail: NEW_PICTURE }, relays: [[now]] });
  await edit({ before: { url: ON_BLOSSOM }, after: { url: NEW_FILM }, relays: [[now]] });
  assert.deepEqual(removed, []);
});

test("an entry that can't be read may name the file, so it stays", async () => {
  const sealed = { ...entry("two", 5, {}), content: "AZ3k9x==?iv=q1" };
  await edit({ ...newFilm, relays: [[now, sealed]] });
  await edit({ ...newFilm, relays: [[now, { ...sealed, content: '"AZ3k9x"' }]] });
  assert.deepEqual(removed, []);
  // A newer version that can be read, without the file, settles it.
  await edit({ ...newFilm, relays: [[now, sealed, entry("two", 6, { url: `${BASE}/u/me/two/film.mp4` })]] });
  assert.deepEqual(removed, [FILM]);
});

test("a private video's magnet link that bitvid once wrote backwards counts too", async () => {
  const magnet = `magnet:?xt=urn:btih:1&ws=${encodeURIComponent(FILM)}`;
  const before = entry("two", 5, { isPrivate: true, magnet: [...magnet].reverse().join("") });
  await edit({ ...newFilm, relays: [[now, before]] });
  await edit({ ...newFilm, relays: [[now]], own: [{ id: "two", pubkey: ME, created_at: 5, tags: [["d", "two"]], magnet: JSON.parse(before.content).magnet }] });
  assert.deepEqual(removed, []);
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

test("so do a magnet link, a media tag, a description, and the person's profile", async () => {
  const uses = [
    [newFilm, entry("two", 5, { magnet: `magnet:?xt=urn:btih:1&ws=${encodeURIComponent(FILM)}` })],
    [newFilm, entry("two", 5, { magnet: `magnet:?xt=urn:btih:1&xs=${encodeURIComponent(FILM.replace(".mp4", ".torrent"))}` })],
    [newFilm, entry("two", 5, {}, { tags: [["imeta", `url ${FILM}`]] })],
    [newPicture, entry("two", 5, { description: `Poster: ${PICTURE}` })],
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

test("the storage had another address when the other video was put up", async () => {
  const others = [
    FILM.replace(BASE, "https://pub-1234.r2.dev"),
    FILM.replace(BASE, "https://s3.example/bucket"),
    FILM.replace("https://files", "http://FILES"),
  ];
  for (const url of others) {
    assert.equal(await wipe({ relays: [[entry("two", 5, { url })]] }), "shared", url);
  }
  // The edited video itself now names the same file at the storage's other address.
  const moved = entry("one", 20, { url: others[0] });
  await edit({ before: { url: FILM }, after: { url: others[0] }, relays: [[moved]] });
  assert.deepEqual(removed, []);
});

test("a short path: the same name anywhere keeps the file, a longer name doesn't", async () => {
  const files = { url: `${BASE}/film.mp4`, thumbnail: "" };
  const names = (url) => [[entry("two", 5, { url })]];
  assert.equal(await wipe({ files, relays: names("https://elsewhere.example/a/film.mp4") }), "shared");
  assert.deepEqual(removed, []);
  assert.equal(await wipe({ files, relays: names(`${BASE}/my-film.mp4`) }), "");
  assert.deepEqual(removed, [files.url]);
});

test("somebody with many videos: the oldest one counts too, however few a relay gives at once", async () => {
  const many = Array.from({ length: 30 }, (_, i) => entry(`more-${i}`, 100 + i, { url: `${BASE}/u/me/${i}/film.mp4` }));
  await edit({ ...newFilm, most: 10, relays: [[now, ...many, entry("two", 5, { url: FILM })]] });
  assert.deepEqual(removed, []);
  await edit({ ...newFilm, most: 10, relays: [[now, ...many]] });
  assert.deepEqual(removed, [FILM]);
});

test("asking ends: too many pages, or too long, and the file stays", async () => {
  const many = (count) =>
    Array.from({ length: count }, (_, i) => entry(`more-${i}`, 100 + i, { url: `${BASE}/u/me/${i}/film.mp4` }));
  assert.equal(await wipe({ most: 2, relays: [many(39)] }), "");
  assert.equal(await wipe({ most: 2, relays: [many(41)] }), "unsure");
  const { now: clock } = Date;
  let at = clock();
  Date.now = () => (at += 5000);
  try {
    assert.equal(await wipe({ most: 2, relays: [many(20)] }), "unsure");
  } finally {
    Date.now = clock;
  }
  assert.deepEqual(removed, [FILM]);
});

test("the entries left behind after deletes don't use the pages up", async () => {
  const gone = Array.from({ length: 60 }, (_, i) => entry(`gone-${i}`, 100 + i, { url: "", deleted: true }));
  assert.equal(await wipe({ most: 2, relays: [[...gone, entry("two", 5, { url: FILM })]] }), "shared");
  assert.equal(await wipe({ most: 2, relays: [gone] }), "");
  assert.deepEqual(removed, [FILM]);
});

test("one of the person's relays doesn't answer: the file stays", async () => {
  await edit({ ...newFilm, relays: [[now], "silent"] });
  // It answers once and then falls silent.
  await edit({ ...newFilm, relays: [[now], "once"] });
  assert.deepEqual(removed, []);
});

const wipe = ({ isTaken = true, files = { url: FILM, thumbnail: "" }, ...world }) =>
  removeUnusedFiles({
    isTaken,
    client: makeClient(world),
    pubkey: ME,
    files,
    deleted: { videoRootId: "one", result: { reverts: [{ targetId: "one-10" }] } },
  });

test("Delete All takes the film along, also while a relay still shows the deleted video", async () => {
  assert.equal(await wipe({ relays: [[old]] }), "");
  assert.deepEqual(removed, [FILM]);
});

test("Delete All leaves a file alone that another video uses, or while it can't tell", async () => {
  assert.equal(await wipe({ relays: [[entry("two", 5, { url: FILM })]] }), "shared");
  assert.equal(await wipe({ relays: ["silent"] }), "unsure");
  assert.equal(await wipe({ relays: [[]], isTaken: false }), "not-taken");
  assert.deepEqual(removed, []);
});

test("Delete All says nothing about a file that isn't in the person's storage", async () => {
  assert.equal(await wipe({ relays: ["silent"], files: { url: "https://elsewhere.example/a.mp4", thumbnail: ON_BLOSSOM } }), "");
  assert.deepEqual(removed, []);
});

test("a removal that fails is told, whatever went wrong", async () => {
  const answers = [
    async () => ({ deleted: [], failed: [{ key: "film.mp4" }], skipped: false, reason: "" }),
    async () => ({ deleted: ["film.mp4"], failed: [{ key: "film.torrent" }], skipped: false, reason: "" }),
    async () => ({ deleted: [], failed: [], skipped: true, reason: "client-error" }),
    async () => {
      throw new Error("no network");
    },
  ];
  for (const answer of answers) {
    r2Service.deleteVideoStorage = answer;
    assert.equal(await wipe({ relays: [[]] }), "failed");
  }
});

test("locked storage is told, on Cloudflare and on any other S3 storage", async () => {
  storageService.isUnlocked = () => false;
  r2Service.deleteVideoStorage = async () => ({ deleted: [], failed: [], skipped: true, reason: "storage-locked" });
  assert.equal(await wipe({ relays: [[]] }), "locked");
  // A locked S3 connection isn't handed out at all.
  r2Service.resolveConnection = async () => null;
  storageService.listConnections = async () => [{ provider: "s3", meta: { publicBaseUrl: BASE } }];
  r2Service.deleteVideoStorage = async () => ({ deleted: [], failed: [], skipped: true, reason: "no-connection" });
  assert.equal(await wipe({ relays: [[]] }), "locked");
});
