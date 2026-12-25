// "Delete All" removes the video's file only once a relay has taken the delete.
// Until then everybody can still see the video, and it has to play.
import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM("<!DOCTYPE html><body></body>", { url: "http://localhost/" });
for (const name of ["document", "HTMLElement", "CustomEvent", "Event", "DOMParser", "Node", "MutationObserver"]) {
  globalThis[name] = window[name];
}
const { Application } = await import("../js/app.js");
const { default: r2Service } = await import("../js/services/r2Service.js");

const yes = { accepted: [{ url: "wss://one" }], failed: [] };
const nothing = { accepted: [], failed: [{ url: "wss://one" }], unconfirmed: true };

async function deleteAll(answer) {
  const said = [];
  const removed = [];
  // The relay holds nothing else of theirs.
  const nostrClient = {
    getDeletePublishRelays: () => ["wss://one"],
    pool: {
      ensureRelay: async () => ({
        subscribe: (_filters, { oneose }) => {
          oneose();
          return { close() {} };
        },
      }),
    },
  };
  r2Service.resolveConnection = async () => ({ publicBaseUrl: "https://files.example" });
  r2Service.deleteVideoStorage = async ({ videos }) => {
    removed.push(...videos.map(({ url }) => url));
    return { deleted: ["film.mp4"], failed: [], skipped: false, reason: "" };
  };
  const video = { id: "v", videoRootId: "root", url: "https://files.example/film.mp4" };
  await Application.prototype.handleDeleteModalConfirm.call(
    {
      pubkey: "a".repeat(64),
      nostrService: { nostrClient, handleFullDeleteVideo: async () => answer() },
      deleteModal: { setBusy() {}, close() {} },
      showStatus() {},
      showSuccess: (message) => said.push(message),
      showError: (message) => said.push(message),
      forceRefreshAllProfiles() {},
    },
    { detail: { video } },
  );
  return { said, removed };
}

const sent = (revert, hard) => () => ({
  result: { confirmed: true, reverts: [{ summary: revert }], deletes: [{ summary: hard }] },
});

test("no relay has confirmed the delete: the file stays, and the page says so", async () => {
  const { said, removed } = await deleteAll(() => ({
    result: { confirmed: false, reverts: [{ summary: nothing }], deletes: [{ summary: nothing }] },
  }));
  assert.deepEqual(removed, []);
  assert.deepEqual(said, [
    "No relay has confirmed the delete yet, so your video and its file are still up. Try again in a bit.",
  ]);
});

test("every relay refused the delete: the file stays", async () => {
  const { said, removed } = await deleteAll(() => {
    throw new Error("Failed to publish video revert to any relay.");
  });
  assert.deepEqual(removed, []);
  assert.deepEqual(said, ["Failed to delete all versions. Please try again."]);
});

test("one relay's yes to either half takes the file away", async () => {
  for (const answer of [sent(yes, nothing), sent(nothing, yes)]) {
    const { said, removed } = await deleteAll(answer);
    assert.deepEqual(removed, ["https://files.example/film.mp4"]);
    assert.deepEqual(said, ["All versions deleted successfully!"]);
  }
});
