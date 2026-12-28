// Scenario (SCN-upload-and-bitlogin):
//   Given the upload window as the page loads it, and a film chosen in it,
//   When it is published, locked in between, or the person signs out,
//   Then the film's address goes out once, or not at all.
import "../test-helpers/no-network-imports.mjs";
import "../test-helpers/setup-localstorage.mjs";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createUiDom } from "./helpers/jsdom-test-helpers.mjs";

// Loaded before there is a page, or the Nostr library is waited for in vain.
const { UploadModal } = await import("../../js/ui/components/UploadModal.js");
const { createAccountCover } = await import("../../js/ui/accountCover.js");
const { clearSignedOutPage } = await import("../../js/app/clearSignedOutPage.js");
const template = await readFile(new URL("../../components/upload-modal.html", import.meta.url), "utf8");
const dom = createUiDom();
Object.assign(globalThis, {
  window: dom.window,
  self: dom.window,
  document: dom.document,
  EventTarget: dom.window.EventTarget,
  MutationObserver: dom.window.MutationObserver,
  fetch: async () => ({ ok: true, text: async () => template }),
});
for (const name of ["HTMLInputElement", "HTMLButtonElement", "HTMLDivElement", "Node"]) {
  globalThis[name] = dom.window[name];
}
after(() => dom.cleanup());

const FILM = "https://films.example/film.webm";
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
let modal, published, errors, uploads;

beforeEach(async () => {
  document.body.innerHTML = '<div id="modalContainer"></div>';
  published = [];
  errors = [];
  uploads = [];
  modal = new UploadModal({
    container: document.getElementById("modalContainer"),
    getCurrentPubkey: () => "pk1",
    publishVideoNote: async (payload) => published.push(payload),
    showError: (message) => errors.push(message),
    storageService: {
      isUnlocked: () => true,
      listConnections: async () => [{ id: "one", provider: "cloudflare_r2", meta: { bucket: "films" } }],
      getConnection: async () => ({ provider: "cloudflare_r2", bucket: "films" }),
    },
  });
  // The page around the window: jsdom plays no film, and nothing leaves this machine.
  modal.captureVideoMetadata = async () => {};
  modal.mediaUploader.uploadVideo = (file, { signal }) =>
    new Promise((resolve) =>
      uploads.push({ signal, finish: () => resolve({ url: FILM, key: file.name, hasValidInfoHash: false }) }),
    );
  await modal.open();
  await settle();
});

async function chooseFilm() {
  Object.defineProperty(modal.inputs.file, "files", {
    configurable: true,
    value: [new File(["film"], "film.webm", { type: "video/webm" })],
  });
  modal.inputs.file.dispatchEvent(new dom.window.Event("change"));
  await settle();
  assert.equal(uploads.length, 1);
}
async function pressPublish() {
  modal.submitButton.click();
  await settle();
}
const addresses = () => published.map((payload) => (payload.legacyFormData || payload).url);

test("choose a film, upload it, publish: its address goes out", async () => {
  modal.inputs.title.value = "My film";
  await chooseFilm();
  await pressPublish();
  assert.deepEqual(published, []);
  assert.deepEqual(errors, ["Please wait for uploads to complete."]);

  uploads[0].finish();
  await settle();
  await pressPublish();
  assert.deepEqual(addresses(), [FILM]);
  assert.equal(errors.length, 1);
  assert.equal(modal.root.classList.contains("hidden"), true);
});

test("while the question about the places stands, nothing has gone out", async () => {
  const bytes = (...parts) => Uint8Array.from(parts.flat());
  const box = (type, ...parts) => {
    const body = parts.flat();
    return [0, 0, 0, body.length + 8, ...Buffer.from(type), ...body];
  };
  const track = box("trak", box("mdia", box("minf", box("stbl", box("stsd", [0, 0, 0, 0, 0, 0, 0, 1], box("camm"))))));
  const film = new File([bytes(box("ftyp"), box("moov", track))], "drone.mp4", { type: "video/mp4" });
  const sent = [];
  const { fetch } = globalThis;
  globalThis.fetch = async (...request) => sent.push(request);
  let choosers = 0;
  modal.inputs.file.addEventListener("click", () => (choosers += 1));
  try {
    Object.defineProperty(modal.inputs.file, "files", { configurable: true, value: [film] });
    modal.inputs.file.dispatchEvent(new dom.window.Event("change"));
    await settle();
    const note = modal.root.querySelector("#video-place-note");
    assert.match(note.textContent, /Nothing is uploaded so far\./);
    modal.inputs.title.value = "My film";
    await pressPublish();
    // Storage and torrent both begin in `uploadVideo`.
    assert.deepEqual([uploads, published, sent], [[], [], []]);
    assert.equal(modal.torrentState.status, "idle");

    note.querySelectorAll("button")[1].click();
    assert.equal(choosers, 1, "the file chooser opens at once");
    await settle();
    assert.deepEqual([uploads, published, sent], [[], [], []]);
    assert.equal(modal.inputs.title.value, "My film");
  } finally {
    globalThis.fetch = fetch;
  }
});

test("locked during the upload, then unlocked: film and words are there and go out", async () => {
  modal.inputs.title.value = "My film";
  modal.inputs.description.value = "Half a sen";
  await chooseFilm();
  const cover = createAccountCover(document, (id) => (id === "uploadModal" ? modal : null));
  cover.show({});
  const buttons = () => [...modal.root.querySelectorAll(".account-cover button")].map((b) => b.textContent);
  assert.ok(buttons().includes("Stop the upload"));

  uploads[0].finish();
  await settle();
  cover.hide();
  assert.equal(uploads[0].signal.aborted, false);
  assert.equal(modal.inputs.title.value, "My film");
  assert.equal(modal.inputs.description.value, "Half a sen");
  assert.equal(modal.results.videoUrl.value, FILM);
  await pressPublish();
  assert.deepEqual(addresses(), [FILM]);
  assert.deepEqual(errors, []);
});

test("signed out during the upload: it stops, and nothing is published", async () => {
  modal.inputs.title.value = "My film";
  await chooseFilm();
  clearSignedOutPage({ applyLoggedOutUiState() {}, uploadModal: modal });
  assert.equal(uploads[0].signal.aborted, true);
  assert.equal(modal.root.classList.contains("hidden"), true);

  uploads[0].finish(); // too late
  await settle();
  assert.equal(modal.isUploading(), false);
  assert.equal(modal.inputs.title.value, "");
  assert.equal(modal.results.videoUrl.value, "");
  await pressPublish();
  assert.deepEqual(published, []);
});
