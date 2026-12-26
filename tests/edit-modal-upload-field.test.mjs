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
