// When the Edit modal re-uploads a thumbnail/video file, the new URL/magnet must
// be written into the field AND the field marked "edited" — otherwise
// EditModal.collect (which gates each field on isEditing: readOnly===false ||
// dataset.isEditing==="true") would keep the ORIGINAL value and the re-upload
// would silently not save. setFieldUnlocked encodes that contract.

import "./test-helpers/setup-localstorage.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { EditModal } from "../js/ui/components/EditModal.js";
import {
  initEditModalUpload,
  setFieldUnlocked,
} from "../js/ui/components/editModalUpload.js";

// Minimal input-element stand-in matching what setFieldUnlocked touches.
function makeInput() {
  return {
    value: "original",
    readOnly: true,
    dataset: {},
    removeAttribute(name) {
      this._removed = this._removed || [];
      this._removed.push(name);
    },
  };
}

// Mirror of EditModal.collect's isEditing() gate.
function isEditing(input) {
  if (!input) return true;
  if (input.dataset?.isEditing === "true") return true;
  return input.readOnly === false;
}

test("setFieldUnlocked sets the value and marks the field edited so it persists", () => {
  const input = makeInput();
  setFieldUnlocked(input, "https://cdn.example.com/new.mp4");

  assert.equal(input.value, "https://cdn.example.com/new.mp4", "value updated");
  assert.equal(input.readOnly, false, "field unlocked");
  assert.equal(input.dataset.isEditing, "true", "marked as user-edited");
  assert.equal(
    isEditing(input),
    true,
    "EditModal.collect would treat it as edited (so the upload persists)",
  );
});

test("setFieldUnlocked is a no-op on a missing field", () => {
  assert.doesNotThrow(() => setFieldUnlocked(null, "x"));
  assert.doesNotThrow(() => setFieldUnlocked(undefined, "x"));
});

test("a picture and a film uploaded at the same time both arrive", async () => {
  const { window } = new JSDOM(`<div>
    <button id="editThumbnailFileBtn"></button><input type="file" id="editThumbnailFile">
    <span id="editThumbnailUploadStatus"></span>
    <button id="editVideoFileBtn"></button><input type="file" id="editVideoFile">
    <span id="editVideoUploadStatus"></span></div>`);
  const before = globalThis.HTMLElement;
  globalThis.HTMLElement = window.HTMLElement;
  try {
    const finish = {};
    const fields = { url: makeInput(), thumbnail: makeInput() };
    const modal = Object.assign(Object.create(EditModal.prototype), {
      fields,
      showError: (message) => assert.fail(message),
      mediaUploader: {
        resolveActiveConnection: async () => ({ configured: true, unlocked: true, credentials: {} }),
        uploadThumbnail: () => new Promise((resolve) => (finish.picture = resolve)),
        uploadVideo: () => new Promise((resolve) => (finish.film = resolve)),
      },
    });
    initEditModalUpload(modal, window.document);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const choose = async (id, name) => {
      const picker = window.document.getElementById(id);
      Object.defineProperty(picker, "files", { value: [{ name }] });
      picker.dispatchEvent(new window.Event("change"));
      await tick();
    };
    await choose("editThumbnailFile", "a.png");
    await choose("editVideoFile", "a.mp4");

    finish.picture({ url: "https://a.example/a.png" });
    await tick();
    assert.equal(fields.thumbnail.value, "https://a.example/a.png");
    assert.equal(window.document.getElementById("editThumbnailUploadStatus").textContent, "Thumbnail uploaded.");
    assert.equal(modal.isUploading(), true, "the film is still on its way");
    finish.film({ url: "https://a.example/a.mp4" });
    await tick();
    assert.equal(fields.url.value, "https://a.example/a.mp4");
    assert.equal(modal.isUploading(), false);

    Object.assign(modal, { reset() {}, setGlobalModalState() {} }).close();
    assert.equal(window.document.body.textContent.trim(), "", "nothing of it stands there for the next video");
  } finally {
    if (before === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = before;
  }
});

test("a file still on its way is dropped once the window is closed", async () => {
  const { window } = new JSDOM(`<div>
    <button id="editVideoFileBtn"></button><input type="file" id="editVideoFile">
    <span id="editVideoUploadStatus"></span></div>`);
  const before = globalThis.HTMLElement;
  globalThis.HTMLElement = window.HTMLElement;
  try {
    let finish;
    const url = makeInput();
    const modal = Object.assign(Object.create(EditModal.prototype), {
      fields: { url },
      reset: () => {},
      setGlobalModalState: () => {},
      showSuccess: () => assert.fail("nobody is waiting for it"),
      mediaUploader: {
        resolveActiveConnection: async () => ({
          configured: true,
          unlocked: true,
          credentials: {},
        }),
        uploadVideo: () => new Promise((resolve) => (finish = resolve)),
      },
    });
    initEditModalUpload(modal, window.document);
    const picker = window.document.getElementById("editVideoFile");
    Object.defineProperty(picker, "files", { value: [{ name: "a.mp4" }] });
    assert.equal(modal.isUploading(), false);
    picker.dispatchEvent(new window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modal.isUploading(), true);

    modal.close();
    assert.equal(modal.isUploading(), false);
    finish({ url: "https://a.example/late.mp4" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(url.value, "original");
  } finally {
    if (before === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = before;
  }
});
