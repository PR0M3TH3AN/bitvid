// After a delete or an edit the page shows the new state at once, also when a
// list was loaded a moment ago, when a load is still running, and when no relay
// ever sends the change back.
import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { NostrClient } from "../js/nostr/client.js";
import { NostrService } from "../js/services/nostrService.js";
import { createFeedCoordinator } from "../js/app/feedCoordinator.js";
import { buildRenderableChannelVideos } from "../js/channelProfile.js";
import { accessControl } from "../js/accessControl.js";
import { showVideoChange, withNewestVersions } from "../js/app/listAfterChange.js";

const ME = "a".repeat(64);
const T0 = 1_700_000_000;
const quiet = { log() {}, info() {}, warn() {}, error() {} };

function event(id, root, title, createdAt) {
  return {
    id: id.repeat(64),
    kind: 30078,
    pubkey: ME,
    created_at: createdAt,
    tags: [["t", "video"], ["d", root]],
    content: JSON.stringify({
      version: 3,
      videoRootId: root,
      title,
      url: `https://example.com/${root}.mp4`,
      mode: "live",
      deleted: false,
      isPrivate: false,
    }),
  };
}

/** The real client, service and list loader, with a relay that takes everything and never says anything. */
function makePage() {
  localStorage.clear();
  const client = new NostrClient();
  client.relays = ["wss://silent.example"];
  client.writeRelays = ["wss://silent.example"];
  client.saveLocalData = () => {};
  client.hydrateVideoHistory = async () => [];
  client.ensureActiveSignerForPubkey = async () => null;
  client.populateNip71MetadataForVideos = async () => {};
  client.subscribeVideos = () => ({ unsub() {} });
  const relay = { answer: () => "ok" };
  client.pool = {
    publish: (_urls, sent) => ({
      on(type, handler) {
        const answer = relay.answer(sent);
        if (type === "ok" && answer === "ok") handler();
        if (type === "failed" && answer !== "ok") handler(new Error(answer));
        return true;
      },
    }),
  };
  let signed = 0;
  client.signerManager.setActiveSigner({
    type: "nsec",
    pubkey: ME,
    canSign: () => true,
    signEvent: async (draft) => ({ ...draft, id: String(++signed).padStart(64, "0"), sig: "0" }),
  });

  const service = new NostrService({ logger: () => {} });
  service.nostrClient = client;
  service.accessControl = { canAccess: () => true, ensureReady: async () => {} };
  service.ensureAccessControlReady = async () => {};
  service.resetVideosCache();
  service.clearVideoSubscription();
  for (const raw of [event("1", "keep", "Stays", T0), event("2", "mine", "Old title", T0 + 1)]) {
    service.ingestLocalVideoEvent(raw);
  }

  const app = Object.assign(
    Object.create(createFeedCoordinator({ devLogger: quiet, userLogger: quiet, nostrClient: client })),
    {
      nostrService: service,
      blacklistedEventIds: new Set(),
      isAuthorBlocked: () => false,
      feedTelemetryState: { activeFeed: "", feeds: new Map() },
      checkRelayHealthWarning() {},
      buildRecentFeedRuntime: () => ({}),
      mountVideoListView: () => app.videoListView.container,
      drawings: [],
      videoListView: {
        container: {},
        currentVideos: [],
        state: {},
        showLoading() {},
      },
      async renderVideoList({ videos, metadata }) {
        app.videoListView.currentVideos = videos;
        app.videoListView.state.feedMetadata = metadata;
        app.drawings.push(videos.map((video) => video.title));
      },
      gate: null,
      feedEngine: {
        // Reads the videos first and draws later, as the real one does.
        async run() {
          const videos = service.getFilteredActiveVideos();
          if (app.gate) await app.gate;
          return { videos, metadata: {} };
        },
      },
    },
  );
  const changes = [];
  for (const name of ["videos:deleted", "videos:edited"]) {
    service.on(name, (detail) => changes.push(showVideoChange(app, detail, app.elsewhere)));
  }
  const titles = () => app.videoListView.currentVideos.map((video) => video.title).sort();
  const mine = () => service.getFilteredActiveVideos().find((video) => video.videoRootId === "mine");
  return {
    app,
    client,
    relay,
    service,
    titles,
    settled: () => Promise.all(changes),
    remove: () =>
      service.handleFullDeleteVideo({ videoRootId: "mine", video: mine(), pubkey: ME, confirm: false }),
    rename: (title) =>
      service.handleEditVideoSubmit({ originalEvent: mine(), updatedData: { title }, pubkey: ME }),
  };
}

test("a deleted video leaves at once, right after the list was loaded, though no relay sends the delete back", async () => {
  const page = makePage();
  await page.app.loadVideos();
  assert.deepEqual(page.titles(), ["Old title", "Stays"]);

  await page.remove();
  assert.deepEqual(page.titles(), ["Stays"], "gone as soon as the delete was accepted");
  await page.settled();
  assert.deepEqual(page.titles(), ["Stays"]);
});

test("a delete that no relay confirms leaves the video in sight, and can be tried again", async () => {
  const page = makePage();
  await page.app.loadVideos();
  page.relay.answer = () => "publish timeout";
  const { document } = new JSDOM(
    `<div data-video-card data-video-id="${"2".repeat(64)}"></div>`,
  ).window;
  page.app.elsewhere = { root: document };
  const cards = () => document.querySelectorAll("[data-video-card]").length;

  const { result } = await page.remove();
  await page.settled();
  assert.equal(cards(), 1, "the card on a channel page stays too");
  assert.equal(result.confirmed, false);
  assert.deepEqual(page.titles(), ["Old title", "Stays"]);
  await page.app.loadVideos(true);
  assert.deepEqual(page.titles(), ["Old title", "Stays"], "also after the list is loaded again");
  assert.equal(page.client.tombstones.size, 0);

  page.relay.answer = () => "ok";
  assert.equal((await page.remove()).result.confirmed, true);
  await page.settled();
  assert.deepEqual(page.titles(), ["Stays"]);
  assert.equal(cards(), 0);
});

test("one relay that takes either half of the delete is enough", async () => {
  for (const takenKind of [30078, 5]) {
    const page = makePage();
    await page.app.loadVideos();
    page.relay.answer = ({ kind }) => (kind === takenKind ? "ok" : "publish timeout");
    assert.equal((await page.remove()).result.confirmed, true, `kind ${takenKind}`);
    await page.settled();
    assert.deepEqual(page.titles(), ["Stays"], `kind ${takenKind}`);
  }
});

test("a delete that every relay refuses changes nothing", async () => {
  const page = makePage();
  await page.app.loadVideos();
  page.relay.answer = () => "blocked";
  const { result } = await page.remove();
  await page.settled();
  assert.equal(result.confirmed, false, "so the uploaded file stays too");
  assert.deepEqual([...new Set([...result.reverts, ...result.deletes].flatMap(({ summary }) => summary.failed.map(({ url }) => url)))], ["wss://silent.example"]);
  assert.equal(page.client.tombstones.size, 0);
  assert.deepEqual(page.titles(), ["Old title", "Stays"]);
  assert.deepEqual(page.service.getFilteredActiveVideos().map((v) => v.title).sort(), ["Old title", "Stays"]);
});

test("a list that was asked for before the delete does not bring the card back", async () => {
  const page = makePage();
  await page.app.loadVideos();
  let open;
  page.app.gate = new Promise((resolve) => (open = resolve));
  const running = page.app.loadVideos(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  await page.remove();
  assert.deepEqual(page.titles(), ["Stays"], "gone while the older load is still running");
  const before = page.app.drawings.length;
  open();
  await running;
  await page.settled();
  assert.ok(page.app.drawings.length > before, "the list was drawn again");
  for (const shown of page.app.drawings.slice(before)) {
    assert.ok(!shown.includes("Old title"), "no later drawing holds the deleted video");
  }
});

test("whatever an older load still draws, the last drawing is the state after the delete", async () => {
  const page = makePage();
  await page.app.loadVideos();
  const old = [...page.app.videoListView.currentVideos];
  let end;
  page.app.loadVideosPromise = new Promise((resolve) => (end = resolve)).then(() =>
    page.app.renderVideoList({ videos: old, metadata: {} }),
  );
  await page.remove();
  end();
  await page.settled();
  assert.deepEqual(page.titles(), ["Stays"]);
});

test("an edited video shows its new title at once, right after a load and during one", async () => {
  const page = makePage();
  await page.app.loadVideos();
  await page.rename("New title");
  assert.deepEqual(page.titles(), ["New title", "Stays"]);
  await page.settled();

  let open;
  page.app.gate = new Promise((resolve) => (open = resolve));
  const running = page.app.loadVideos(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await page.rename("Newest title");
  assert.deepEqual(page.titles(), ["Newest title", "Stays"]);
  const before = page.app.drawings.length;
  open();
  await running;
  await page.settled();
  for (const shown of page.app.drawings.slice(before)) {
    assert.deepEqual([...shown].sort(), ["Newest title", "Stays"]);
  }
});

test("the list somebody is on stays that list", async () => {
  const page = makePage();
  await page.app.loadVideos();
  page.app.feedTelemetryState.activeFeed = "trending";
  const asked = [];
  page.app.refreshFeed = async (feed) => asked.push(feed);
  await page.remove();
  await page.settled();
  assert.deepEqual(asked, ["trending"]);
  assert.equal(page.app.feedTelemetryState.activeFeed, "trending");
});

test("channel and subscription lists lose the card at once and are drawn again", async () => {
  const page = makePage();
  await page.app.loadVideos();
  const { document } = new JSDOM(
    `<div data-video-card="true" data-video-id="${"1".repeat(64)}"></div>
     <div data-video-card="true" data-video-id="${"2".repeat(64)}"></div>
     <li data-video-id="${"2".repeat(64)}"></li>`,
  ).window;
  const again = [];
  page.app.elsewhere = {
    root: document,
    subscriptions: { refreshActiveFeed: async () => again.push("subscriptions") },
    refreshChannelGrid: async () => { again.push("channel"); throw new Error("offline"); },
  };
  assert.equal(page.service.getActiveVideosByAuthors([ME]).length, 2);
  await page.remove();
  assert.deepEqual(
    [...document.querySelectorAll("[data-video-card]")].map((card) => card.dataset.videoId[0]),
    ["1"],
  );
  assert.equal(document.querySelectorAll("li").length, 1, "only cards are taken away");
  assert.deepEqual(page.service.getActiveVideosByAuthors([ME]).map((video) => video.title), ["Stays"]);
  await page.settled();
  assert.deepEqual(again.sort(), ["channel", "subscriptions"], "one failing list does not stop the others");
});

test("a relay that still holds the old entry doesn't put it back on the channel page", async (t) => {
  t.mock.method(accessControl, "canAccess", () => true);
  const page = makePage();
  const onRelay = [event("2", "mine", "Old title", T0 + 1)];
  const shown = () => buildRenderableChannelVideos({ events: onRelay, app: { nostrService: page.service } });
  assert.deepEqual(shown().map((video) => video.title), ["Old title"]);
  await page.remove();
  assert.deepEqual(shown(), []);
});

test("after an edit the author's list holds the new version once", async () => {
  const page = makePage();
  await page.app.loadVideos();
  await page.rename("New title");
  assert.deepEqual(
    page.service.getActiveVideosByAuthors([ME]).map((video) => video.title).sort(),
    ["New title", "Stays"],
  );
  await page.settled();
});

test("withNewestVersions keeps order and leaves unknown videos alone", () => {
  const shown = [{ id: "x", created_at: 5 }, { id: "a", videoRootId: "r", created_at: 1 }, { id: "g", created_at: 1 }];
  const newest = [{ id: "b", videoRootId: "r", created_at: 2 }, { id: "a", videoRootId: "r", created_at: 1 }];
  const result = withNewestVersions(shown, { newest, isGone: (video) => video.id === "g" });
  assert.deepEqual(result.map((video) => video.id), ["x", "b"]);
});
