import "./test-helpers/setup-localstorage.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as NostrTools from "nostr-tools";

globalThis.window ??= globalThis;
window.NostrTools = NostrTools;

const { Application } = await import("../js/app.js");
const { accessControl } = await import("../js/accessControl.js");
const { setWhitelistMode } = await import("../js/config.js");
const { userBlocks } = await import("../js/userBlocks.js");
const { isHiddenBySite } = await import("../js/hiddenBySite.js");
const { default: nostrService } = await import("../js/services/nostrService.js");
const { ProfileDirectMessageHelper } = await import(
  "../js/ui/profileModal/ProfileDirectMessageHelper.js"
);

const ME = "a".repeat(64);
const LISTED = "b".repeat(64);
const OTHER = "c".repeat(64);
const npub = NostrTools.nip19.npubEncode;
const video = (pubkey) => ({
  id: pubkey.slice(0, 63) + "1", pubkey, title: "A video", url: "https://files.example/v.mp4", created_at: 1,
});

// Somebody signed in whose own block list is empty.
const app = {
  normalizeHexPubkey: (value) => (typeof value === "string" ? value.toLowerCase() : null),
  isUserLoggedIn: () => true,
  isAuthorBlocked: Application.prototype.isAuthorBlocked,
  shouldHideCommentAuthor: Application.prototype.shouldHideCommentAuthor,
};

beforeEach(() => {
  userBlocks.reset();
  setWhitelistMode(false); // An open site: only the block list counts here.
  accessControl._applyState({ editors: [], whitelist: [], blacklist: [npub(LISTED)] });
});
afterEach(() => {
  accessControl._applyState({ editors: [], whitelist: [], blacklist: [] });
});

test("the person's own list stays out of it", () => {
  assert.deepEqual(userBlocks.getBlockedPubkeys(), []);
  assert.equal(isHiddenBySite(LISTED), true);
  assert.equal(isHiddenBySite(OTHER), false);
  assert.equal(isHiddenBySite(""), false);
});

test("a list kept from an earlier visit counts before its hex form is there", () => {
  accessControl.blacklistPubkeys = new Set();
  assert.equal(isHiddenBySite(LISTED), true);
  assert.equal(isHiddenBySite(OTHER), false);
});

test("lists, search and tags leave the account's videos out", () => {
  const shown = nostrService.filterVideos([video(LISTED), video(OTHER)], {
    isAuthorBlocked: (pubkey) => app.isAuthorBlocked(pubkey),
  });
  assert.deepEqual(shown.map(({ pubkey }) => pubkey), [OTHER]);
});

test("a creator's page and a direct link ask the site's list themselves", () => {
  assert.equal(accessControl.canAccess(video(LISTED)), false);
  assert.equal(accessControl.canAccess(npub(LISTED)), false);
  assert.equal(accessControl.canAccess(video(OTHER)), true);
});

test("similar videos and whatever else asks for blocked authors", () => {
  assert.equal(app.isAuthorBlocked(LISTED), true);
  assert.equal(app.isAuthorBlocked(OTHER), false);
});

test("comments", () => {
  assert.equal(app.shouldHideCommentAuthor(LISTED), true);
  assert.equal(app.shouldHideCommentAuthor(OTHER), false);
});

test("chats, also when the messages are already there", async () => {
  const helper = Object.assign(Object.create(ProfileDirectMessageHelper.prototype), {
    mainController: {
      normalizeHexPubkey: (value) => value,
      services: { userBlocks },
    },
    controller: { activeDmConversationId: "" },
    resolveActiveDmRecipient: () => null,
    groupDirectMessages: () => [LISTED, OTHER].map((remoteHex) => ({ remoteHex, messages: [], latestMessage: {} })),
  });
  for (const name of [
    "resolveProfileSummaryForPubkey", "resolveDirectMessagePreviewForConversation",
    "buildDmRecipientContext", "buildDmMessageTimeline",
  ]) {
    helper[name] = () => ({});
  }
  const { conversations } = await helper.buildDmConversationData([], { actorPubkey: ME });
  assert.equal(conversations.length, 1);
  assert.ok(!JSON.stringify(conversations).includes(LISTED));
});

test("the person's own blocks still count beside it", () => {
  userBlocks.blockedPubkeys.add(OTHER);
  assert.equal(app.isAuthorBlocked(OTHER), true);
  assert.equal(app.shouldHideCommentAuthor(OTHER), true);
});
