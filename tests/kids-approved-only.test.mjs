// For Kids shows only creators bitvid has approved. The uploader's own mark is
// needed as well, but is never enough. When in doubt, a video stays out.

import assert from "node:assert/strict";
import test from "node:test";
import "./test-helpers/setup-localstorage.mjs";
import { nip19 } from "nostr-tools";
import { accessControl } from "../js/accessControl.js";
import { createKidsAudienceFilterStage } from "../js/feedEngine/kidsAudienceFilterStage.js";
import { createFeedCoordinator } from "../js/app/feedCoordinator.js";
import { FEED_TYPES } from "../js/constants.js";

const APPROVED = "a".repeat(64);
const STRANGER = "b".repeat(64);
const video = (pubkey, extra = {}) => ({
  id: `${pubkey.slice(0, 4)}-${JSON.stringify(extra)}`,
  pubkey,
  title: "T",
  url: "https://example.com/v.mp4",
  isForKids: true,
  ...extra,
});

async function run(videos, runtime = {}, options = {}) {
  const why = [];
  const kept = await createKidsAudienceFilterStage(options)(
    videos.map((entry) => ({ video: entry })),
    {
      runtime: { shouldIncludeVideo: () => true, ...runtime },
      addWhy: (entry) => why.push(entry.reason),
    },
  );
  return { kept: kept.map((item) => item.video.pubkey), why };
}

const isApprovedCreator = (pubkey) => pubkey === APPROVED;

test("only approved creators' videos are kept", async () => {
  const { kept, why } = await run([video(APPROVED), video(STRANGER)], {
    isApprovedCreator,
  });
  assert.deepEqual(kept, [APPROVED]);
  assert.deepEqual(why, ["creator-not-approved"]);
});

test("an approved creator's video still needs the kids mark", async () => {
  const { kept, why } = await run([video(APPROVED, { isForKids: false })], {
    isApprovedCreator,
  });
  assert.deepEqual(kept, []);
  assert.deepEqual(why, ["not-for-kids"]);
});

test("nothing is kept while nobody can say who is approved", async () => {
  for (const check of [
    () => undefined,
    () => {
      throw new Error("no list yet");
    },
  ]) {
    const { kept } = await run([video(APPROVED)], { isApprovedCreator: check });
    assert.deepEqual(kept, []);
  }
});

test("without a check of its own the page asks the site's approved list", async () => {
  accessControl.whitelist = new Set([nip19.npubEncode(APPROVED)]);
  accessControl.whitelistPubkeys = new Set([APPROVED]);
  assert.deepEqual((await run([video(APPROVED), video(STRANGER)])).kept, [APPROVED]);

  // Everybody may be seen on the site, and that changes nothing here.
  accessControl.whitelistEnabled = false;
  assert.equal(accessControl.canAccess(STRANGER), true);
  assert.equal(accessControl.isApprovedCreator(STRANGER), false);

  accessControl.whitelist = new Set();
  accessControl.whitelistPubkeys = new Set();
  assert.deepEqual((await run([video(APPROVED)])).kept, []);
});

test("if sorting fails, For Kids stays empty instead of showing everything", async () => {
  const quiet = { log() {}, warn() {}, error() {} };
  for (const feedEngine of [
    null,
    { run: async () => { throw new Error("sorting failed"); } },
  ]) {
    const rendered = [];
    const app = {
      ...createFeedCoordinator({ devLogger: quiet, userLogger: quiet }),
      feedEngine,
      blacklistedEventIds: new Set(),
      nostrService: { getVideosMap: () => new Map() },
      getActiveModerationThresholds: () => null,
      updateFeedTelemetryMetadata() {},
      renderVideoList: (payload) => rendered.push(payload.videos),
    };
    await app.refreshFeed(FEED_TYPES.KIDS, {
      fallbackVideos: [video(STRANGER, { isForKids: false })],
    });
    assert.deepEqual(rendered, [[]]);
  }
});
