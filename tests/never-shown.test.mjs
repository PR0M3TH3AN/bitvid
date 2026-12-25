import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { finalizeEvent, getPublicKey } from "nostr-tools";
import {
  NOT_AVAILABLE_MESSAGE,
  isNeverShownAccount,
  isNeverShownAddress,
  isNeverShownEvent,
  isNeverShownVideo,
  wasNeverShown,
} from "../js/neverShown.js";
import { convertEventToVideo } from "../js/nostr/nip71.js";
import { buildVideoFromNip71Event } from "../js/nostr/nip71IngestAdapter.js";
import { shimLegacySimplePoolMethods } from "../js/nostr/toolkit.js";
import { PersistenceManager } from "../js/nostr/managers/PersistenceManager.js";
import { loadCachedChannelVideos, saveCachedChannelVideos } from "../js/channelProfileVideos.js";
import { profileCache } from "../js/state/profileCache.js";
import { LinkPreviewService } from "../js/services/linkPreviewService.js";
import { downloadAttachment } from "../js/services/attachmentService.js";
import { createPlaybackCoordinator } from "../js/app/playbackCoordinator.js";
import nostrService from "../js/services/nostrService.js";

// Both made up: a test key, and a name under a domain that can't exist.
const LISTED_KEY = Uint8Array.from(Buffer.from("c1".repeat(32), "hex"));
const LISTED = getPublicKey(LISTED_KEY);
const OTHER_KEY = Uint8Array.from(Buffer.from("c2".repeat(32), "hex"));
const OTHER = getPublicKey(OTHER_KEY);
const HOST = "never-shown.invalid";

const own = (fields, key = OTHER_KEY) =>
  finalizeEvent(
    {
      kind: 30078,
      created_at: 1_760_000_000,
      tags: [["d", "x"], ["t", "video"]],
      content: JSON.stringify({ version: 3, title: "A video", url: "https://files.example/v.mp4", ...fields }),
    },
    key,
  );
const nip71 = (imeta, { key = OTHER_KEY, tags = [], kind = 21 } = {}) =>
  finalizeEvent(
    { kind, created_at: 1_760_000_000, tags: [["title", "A video"], ["imeta", ...imeta], ...tags], content: "" },
    key,
  );
const GOOD_IMETA = ["url https://files.example/v.mp4", "m video/mp4"];

test("an account on the list is found however its key is written", () => {
  assert.equal(isNeverShownAccount(LISTED), true);
  assert.equal(isNeverShownAccount(` ${LISTED.toUpperCase()} `), true);
  assert.equal(isNeverShownAccount(OTHER), false);
  assert.equal(isNeverShownAccount(undefined), false);
});

test("a host on the list is found with its subdomains, in every form a browser would open", () => {
  for (const address of [
    `https://${HOST}/v.mp4`,
    `http://MEDIA.${HOST.toUpperCase()}:8443/v.mp4`,
    `https://${HOST}./v.mp4`,
    `https://someone@${HOST}/v.mp4`,
    `//${HOST}/p.jpg`,
    `https:\\\\${HOST}\\p.jpg`,
    `https:/${HOST}/p.jpg`,
    `ht\ntps://${HOST}/p.jpg`,
    `https://never%2Dshown.invalid/p.jpg`,
    `url https://${HOST}/v.mp4`,
    `magnet:?xt=urn:btih:${"a".repeat(40)}&ws=${encodeURIComponent(`https://a.${HOST}/v.mp4`)}`,
    `magnet:?xt=urn:btih:${"a".repeat(40)}&dn=100%&xs=https%3A%2F%2F${HOST}`,
  ]) {
    assert.equal(isNeverShownAddress(address), true, address);
  }
  for (const address of [
    `https://not-${HOST}/v.mp4`,
    `https://${HOST}.example/v.mp4`,
    `https://files.example/${HOST}/v.mp4`,
    "https://files.example/v.mp4",
    "",
    null,
  ]) {
    assert.equal(isNeverShownAddress(address), false, String(address));
  }
});

test("no reader makes a video of such a note, whichever address points there", () => {
  assert.ok(!convertEventToVideo(own({})).invalid);
  for (const event of [
    own({}, LISTED_KEY),
    own({ url: `https://${HOST}/v.mp4` }),
    own({ thumbnail: `https://m.${HOST}/p.jpg` }),
    own({ magnet: `magnet:?xt=urn:btih:${"a".repeat(40)}&ws=https%3A%2F%2F${HOST}%2Fv` }),
  ]) {
    const video = convertEventToVideo(event);
    assert.equal(video.invalid, true);
    assert.deepEqual([video.url, video.thumbnail, video.title], [undefined, undefined, undefined]);
  }
  assert.ok(!buildVideoFromNip71Event(nip71(GOOD_IMETA)).invalid);
  for (const event of [
    nip71(GOOD_IMETA, { key: LISTED_KEY }),
    nip71([`url https://${HOST}/v.mp4`, "m video/mp4"]),
    nip71([...GOOD_IMETA, `image https://${HOST}/p.jpg`]),
    nip71([...GOOD_IMETA, `fallback https://${HOST}/v.mp4`]),
    nip71(GOOD_IMETA, { tags: [["thumb", `https://${HOST}/p.jpg`]], kind: 34235 }),
  ]) {
    assert.equal(buildVideoFromNip71Event(event).invalid, true);
  }
});

test("a mention in a title or description takes no video away", () => {
  assert.equal(isNeverShownEvent(own({ title: `About https://${HOST}`, description: `https://${HOST}/` })), false);
  assert.equal(isNeverShownEvent(nip71(GOOD_IMETA, { tags: [["summary", `https://${HOST}/`]] })), false);
});

test("nothing by a listed account passes any relay pool, and a link to it is remembered", () => {
  let verified = 0;
  const pool = shimLegacySimplePoolMethods({
    subscribeMany() {},
    verifyEvent: () => {
      verified += 1;
      return true;
    },
  });
  for (const kind of [0, 1, 4, 7, 1111, 30078]) {
    const event = finalizeEvent({ kind, created_at: 1, tags: [], content: "hello" }, LISTED_KEY);
    assert.equal(pool.verifyEvent(event), false, `kind ${kind}`);
    assert.equal(wasNeverShown(event.id), true);
  }
  assert.equal(pool.verifyEvent(own({ url: `https://${HOST}/v.mp4` })), false);
  assert.equal(verified, 0);
  const fine = own({});
  assert.equal(pool.verifyEvent(fine), true);
  assert.equal(wasNeverShown(fine.id), false);
  assert.equal(pool.verifyEvent(finalizeEvent({ kind: 1, created_at: 1, tags: [], content: `https://${HOST}` }, OTHER_KEY)), true);
});

const kept = [
  { id: "1", title: "fine", pubkey: OTHER, created_at: 3, url: "https://files.example/v.mp4" },
  { id: "2", title: "by the account", pubkey: LISTED, created_at: 2, url: "https://files.example/v.mp4" },
  { id: "3", title: "file there", pubkey: OTHER, created_at: 1, url: `https://${HOST}/v.mp4` },
  { id: "4", title: "second address", pubkey: OTHER, created_at: 1, url: "https://files.example/v.mp4", sources: [{ url: `https://${HOST}/v.mp4` }] },
  { id: "5", title: "picture there", pubkey: OTHER, created_at: 1, url: "https://files.example/v.mp4", thumbnail: `https://${HOST}/p.jpg` },
];

test("copies kept in the browser from before are dropped too", () => {
  assert.deepEqual(kept.filter((video) => !isNeverShownVideo(video)).map((video) => video.id), ["1"]);

  // Every list goes through this, also for the author of a video.
  const seen = nostrService.isViewerVideoAuthor;
  nostrService.isViewerVideoAuthor = () => true;
  try {
    assert.deepEqual(nostrService.filterVideos(kept).map((video) => video.id), ["1"]);
  } finally {
    nostrService.isViewerVideoAuthor = seen;
  }

  const client = {
    allEvents: new Map(), activeMap: new Map(), rawEvents: new Map(), tombstones: new Map(),
    dirtyEventIds: new Set(), dirtyTombstones: new Set(), rootCreatedAtByRoot: new Map(),
    applyRootCreatedAt() {}, applyTombstoneGuard() {}, recordTombstone() {},
    getActiveKey: (video) => video.id,
  };
  const manager = new PersistenceManager(client);
  manager.applyCachedPayload(
    { version: 1, savedAt: Date.now(), events: new Map(kept.map((video) => [video.id, video])), tombstones: new Map() },
    "test",
  );
  assert.deepEqual([...client.allEvents.keys()], ["1"]);
  assert.deepEqual([...client.activeMap.keys()], ["1"]);
});

test("a creator's saved page and saved profile give nothing back", () => {
  const values = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) },
  });
  try {
    saveCachedChannelVideos(OTHER, kept);
    assert.deepEqual(loadCachedChannelVideos(OTHER).map((video) => video.id), ["1"]);
    profileCache.setProfile(OTHER, { name: "someone", picture: "https://files.example/a.jpg" }, { persist: false });
    profileCache.setProfile(LISTED, { name: "listed", picture: "https://files.example/a.jpg" }, { persist: false });
    assert.equal(profileCache.getProfile(OTHER)?.name, "someone");
    assert.equal(profileCache.getProfile(LISTED), null);
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  }
});

test("a link preview and an attachment are never fetched from there", async () => {
  const asked = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return { ok: true, text: async () => "" };
  };
  try {
    const previews = new LinkPreviewService();
    assert.equal(await previews.getPreview(`https://${HOST}/page`), null);
    await assert.rejects(downloadAttachment({ url: `https://${HOST}/file` }));
    assert.deepEqual(asked, []);
  } finally {
    globalThis.fetch = before;
  }
});

function player() {
  const said = [];
  const played = [];
  const app = {
    ...createPlaybackCoordinator({
      devLogger: { warn() {}, error() {}, log() {} },
      safeDecodeMagnet: (value) => value,
      isValidMagnetUri: () => true,
    }),
    blacklistedEventIds: new Set(),
    videosMap: new Map(),
    showError: (message) => said.push(message),
    setLastModalTrigger() {},
    getOldEventById: async () => null,
    playbackStrategyService: { play: async (options) => played.push(options) },
  };
  return { app, said, played };
}

test("a direct link says plainly that the video isn't available, and plays nothing", async () => {
  const dropped = own({ url: `https://${HOST}/v.mp4` });
  assert.equal(isNeverShownEvent(dropped), true);
  const { app, said, played } = player();
  await app.playVideoByEventId(dropped.id, { url: "https://files.example/v.mp4" });
  app.videosMap.set("3", kept[2]);
  await app.playVideoByEventId("3");
  assert.deepEqual(said, [NOT_AVAILABLE_MESSAGE, NOT_AVAILABLE_MESSAGE]);
  assert.deepEqual(played, []);
});

test("the player itself takes no address there, whoever asks", async () => {
  const { app, said, played } = player();
  await app.playVideoWithFallback({ url: `https://${HOST}/v.mp4` });
  await app.playVideoWithFallback({ magnet: `magnet:?xt=urn:btih:${"a".repeat(40)}&ws=https%3A%2F%2F${HOST}` });
  assert.deepEqual(said, [NOT_AVAILABLE_MESSAGE, NOT_AVAILABLE_MESSAGE]);
  assert.deepEqual(played, []);
  await app.playVideoWithFallback({ url: "https://files.example/v.mp4" });
  assert.equal(played.length, 1);
});

test("link previews for other sites ask the same list", () => {
  const source = readFileSync(new URL("../api/og.js", import.meta.url), "utf8");
  assert.match(source, /isNeverShownEvent\(videoEvent\)/);
});
