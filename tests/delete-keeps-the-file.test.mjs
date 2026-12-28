// "Delete All" removes the video's file only once a relay has taken the delete.
// Until then everybody can still see the video, and it has to play.
import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM("<!DOCTYPE html><body></body>", { url: "http://localhost/" });
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "CustomEvent", "Event", "DOMParser", "Node", "MutationObserver"]) {
  globalThis[name] = window[name];
}
const { Application } = await import("../js/app.js");
const { default: r2Service, R2Service } = await import("../js/services/r2Service.js");
const { default: storageService } = await import("../js/services/storageService.js");
const { MyVideosController } = await import("../js/ui/profileModal/MyVideosController.js");
const { nostrClient: pageClient } = await import("../js/nostrClientFacade.js");

const yes = { accepted: [{ url: "wss://one" }], failed: [] };
const nothing = { accepted: [], failed: [{ url: "wss://one" }], unconfirmed: true };

async function deleteAll(answer, { remove, unlocked = true, next } = {}) {
  const said = [];
  storageService.isUnlocked = () => unlocked;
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
    if (remove) {
      return remove();
    }
    removed.push(...videos.map(({ url }) => url));
    return { deleted: ["film.mp4"], failed: [], skipped: false, reason: "" };
  };
  let app;
  const video = { id: "v", videoRootId: "root", url: "https://files.example/film.mp4" };
  await Application.prototype.handleDeleteModalConfirm.call(
    (app = {
      pubkey: "a".repeat(64),
      nostrService: { nostrClient, handleFullDeleteVideo: async () => {
        app.pubkey = next || app.pubkey;
        return answer();
      } },
      deleteModal: { setBusy() {}, close() {} },
      showStatus: (message) => message && said.push(message),
      showSuccess: (message) => said.push(message),
      showError: (message) => said.push(message),
      forceRefreshAllProfiles() {},
    }),
    { detail: { video } },
  );
  return { said, removed };
}

const sent = (revert, hard) => () => ({
  result: { confirmed: true, places: [{ url: "wss://one", state: "gone" }], reverts: [{ summary: revert }], deletes: [{ summary: hard }] },
});

test("no relay has confirmed the delete: the file stays, and the page says so", async () => {
  const { said, removed } = await deleteAll(() => ({
    result: { confirmed: false, places: [{ url: "wss://one", state: "waiting" }], reverts: [{ summary: nothing }], deletes: [{ summary: nothing }] },
  }));
  assert.deepEqual(removed, []);
  assert.deepEqual(said, [
    "Deleting. Please wait.",
    "Not deleted yet. No answer so far from: one. bitvid tries again by itself while it's open.",
  ]);
});

test("every relay refused the delete: the file stays", async () => {
  const { said, removed } = await deleteAll(() => {
    throw new Error("Failed to publish video revert to any relay.");
  });
  assert.deepEqual(removed, []);
  assert.deepEqual(said, ["Deleting. Please wait.", "Failed to delete all versions. Please try again."]);
});

test("one relay's yes to either half takes the file away", async () => {
  for (const answer of [sent(yes, nothing), sent(nothing, yes)]) {
    const { said, removed } = await deleteAll(answer);
    assert.deepEqual(removed, ["https://files.example/film.mp4"]);
    assert.deepEqual(said, ["Deleting. Please wait.", "Your video is deleted."]);
  }
});

test("another account is signed in when the answer comes: it hears nothing of it, and no file goes", async () => {
  for (const answer of [sent(yes, yes), () => { throw new Error("no relay"); }]) {
    const { said, removed } = await deleteAll(answer, { next: "b".repeat(64) });
    assert.deepEqual(said, ["Deleting. Please wait."]);
    assert.deepEqual(removed, []);
  }
});

test("the film can't be removed, or storage is locked: the page says so, last of all", async () => {
  const failed = await deleteAll(sent(yes, yes), {
    remove: () => ({ deleted: [], failed: [{ key: "film.mp4" }], skipped: false, reason: "" }),
  });
  assert.equal(
    failed.said.at(-1),
    "The video is deleted, but its file couldn't be removed from your storage. You can remove it under My Videos. If you uploaded it today, it's listed there tomorrow.",
  );
  const locked = await deleteAll(sent(yes, yes), {
    unlocked: false,
    remove: () => ({ deleted: [], failed: [], skipped: true, reason: "storage-locked" }),
  });
  assert.equal(
    locked.said.at(-1),
    "The video is deleted, but its file is still in your storage, because that's locked. Unlock it, then remove the file under My Videos. If you uploaded it today, it's listed there tomorrow.",
  );
});

test("after unlocking, My Videos offers that file, also when it was the person's only video", async () => {
  const me = "a".repeat(64);
  const { document } = window;
  const page = await readFile(new URL("../components/profile-modal.html", import.meta.url), "utf8");
  const keys = ["u/me/one/film.mp4", "u/me/one/film.torrent"];
  let settings = { publicBaseUrl: "https://files.example", bucket: "b", accessKeyId: "", secretAccessKey: "" };
  const storage = new R2Service({ ensureS3SdkLoaded: async () => {}, makeR2Client: () => ({}), makeS3Client: () => ({}) });
  storage.resolveConnection = async () => settings;
  storage.listObjects = async () => keys.map((key) => ({ key, putAt: 5 }));
  // What the page holds after "Delete All": the marker of the deleted video.
  pageClient.allEvents.clear();
  pageClient.allEvents.set("gone", { id: "gone", kind: 30078, pubkey: me, created_at: 9, videoRootId: "root", tags: [["d", "root"]], url: "", deleted: true });

  const offered = async () => {
    document.body.innerHTML = page;
    const pane = new MyVideosController({
      services: { r2Service: storage, nostrService: { fetchVideosByAuthors: async () => [] } },
      normalizeHexPubkey: (value) => value,
      getActivePubkey: () => me,
      safeEncodeNpub: () => "npub1me",
    });
    pane.cacheDomReferences();
    await pane.populate({ forceFetch: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const section = document.getElementById("profileMyVideosOrphans");
    return section.classList.contains("hidden")
      ? []
      : [...section.querySelectorAll("li")].map((row) => [row.querySelector("span").textContent, row.querySelector("button").textContent]);
  };
  assert.deepEqual(await offered(), [], "nothing can be listed while storage is locked");
  settings = { ...settings, accessKeyId: "key", secretAccessKey: "secret" };
  assert.deepEqual(await offered(), keys.map((key) => [key, "Delete file"]));
  pageClient.allEvents.clear();
  assert.deepEqual(await offered(), keys.map((key) => [key, "Delete file"]), "no entry left at all");
});
