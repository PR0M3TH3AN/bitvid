// Scenario (SCN-account-cover):
//   Given BitLogin is locked while a window with typed words is open,
//   When the account is covered and uncovered again,
//   Then nothing of it can be seen or pressed meanwhile, and the words are there.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

import { UploadModal } from "../../js/ui/components/UploadModal.js";
import {
  closeAccountWindows,
  createAccountCover,
  LOCKED_TEXT,
  UPLOAD_GOES_ON_TEXT,
} from "../../js/ui/accountCover.js";

function makePage(view = "<section data-account-view>mine</section>") {
  const { window } = new JSDOM(`<body>
    <button id="profileButton"><img id="profileAvatar" src="me.png"><span id="profileUnreadDot"></span></button>
    <div id="notificationPortal"></div>
    <main id="viewContainer">${view}</main>
    <div id="modalContainer">
      <div id="uploadModal"><div class="modal-sheet"><form>
        <button type="button" class="modal-close">x</button><input id="title"></form></div></div>
      <div id="playerModal"><div class="bv-modal__panel"><video></video></div></div>
    </div></body>`);
  return window.document;
}
const isCovered = (element) =>
  Boolean(element.closest(".is-behind-cover[inert]"));

test("covers the account's windows, lists and picture, not the video", () => {
  const doc = makePage();
  const title = doc.getElementById("title");
  title.value = "My first vid";
  title.focus();
  const cover = createAccountCover(doc);
  cover.show({});

  assert.equal(isCovered(title), true);
  assert.equal(isCovered(doc.querySelector("[data-account-view]")), true);
  assert.equal(doc.getElementById("profileAvatar").classList.contains("hidden"), true);
  assert.equal(isCovered(doc.querySelector("video")), false);
  assert.equal(doc.querySelectorAll("#playerModal .account-cover").length, 0);
  const inUpload = doc.querySelector("#uploadModal .account-cover");
  assert.ok(inUpload.textContent.includes(LOCKED_TEXT));
  assert.equal(doc.activeElement.textContent, "Unlock");

  cover.hide();
  assert.equal(isCovered(title), false);
  assert.equal(title.value, "My first vid");
  assert.equal(doc.activeElement, title);
  assert.equal(doc.querySelectorAll(".account-cover, [inert], .is-behind-cover").length, 0);
  assert.equal(doc.getElementById("profileAvatarLocked"), null);
  assert.equal(doc.getElementById("profileAvatar").classList.contains("hidden"), false);
});

test("while locked, the sign-in window shows only what unlocks", () => {
  const doc = makePage();
  const window = readFileSync(new URL("../../components/login-modal.html", import.meta.url), "utf8");
  doc.getElementById("modalContainer").insertAdjacentHTML("beforeend", window);
  const shown = (selector) => !doc.querySelector(selector).closest("#loginModal .hidden");
  const title = () =>
    doc.querySelector("#loginModalTitle > :not(.hidden)").textContent.trim();
  doc.getElementById("loginModal").classList.remove("hidden");
  let isUploading = false;
  const cover = createAccountCover(doc, () => ({ isUploading: () => isUploading }));
  const others = ["[data-login-providers]", "#openApplicationModal"];

  assert.equal(title(), "Login Options");
  cover.show({});
  assert.equal(title(), "BitLogin is locked");
  assert.equal(shown("#bitloginWidget"), true);
  assert.deepEqual(others.filter(shown), []);
  assert.equal(shown('[data-while-locked="upload"]'), false);
  cover.hide();
  assert.equal(title(), "Login Options");
  assert.deepEqual(others.filter(shown), others);

  isUploading = true;
  cover.show({});
  assert.equal(shown('[data-while-locked="upload"]'), true);
  cover.hide();
  assert.equal(shown('[data-while-locked="upload"]'), false);
});

test("a list anybody may see stays, one opened later is covered", async () => {
  const doc = makePage("<section>everyone's</section>");
  const cover = createAccountCover(doc);
  cover.show({});
  const view = doc.getElementById("viewContainer");
  assert.equal(view.querySelector(".account-cover"), null);

  view.innerHTML = "<section data-account-view>mine</section>";
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(isCovered(view.firstElementChild), true);

  view.innerHTML = "<section>everyone's</section>";
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(view.querySelector(".account-cover"), null);
  cover.hide();
});

test("the buttons unlock, sign out and close the window", () => {
  const doc = makePage();
  const pressed = [];
  doc.querySelector(".modal-close").addEventListener("click", () => pressed.push("closed"));
  const cover = createAccountCover(doc);
  cover.show({
    onUnlock: () => pressed.push("unlock"),
    onSignOut: () => pressed.push("sign out"),
  });
  doc.querySelectorAll("#uploadModal .account-cover button").forEach((b) => b.click());
  assert.deepEqual(pressed, ["unlock", "sign out", "closed"]);
  cover.hide();
});

test("while an upload runs, the button says what it does", async () => {
  const doc = makePage();
  let isUploading = true;
  const did = [];
  doc.querySelector(".modal-close").addEventListener("click", () => did.push("stopped"));
  const cover = createAccountCover(doc, () => ({
    isUploading: () => isUploading,
    putAway: () => did.push("put away"),
  }));
  cover.show({});
  const last = () =>
    Array.from(doc.querySelectorAll("#uploadModal .account-cover button")).at(-1);
  const signOut = () => doc.querySelectorAll("#uploadModal .account-cover button")[1].textContent;
  const goesOn = () =>
    Array.from(doc.querySelectorAll("#uploadModal .account-cover__text:not(.hidden)"))
      .some((line) => line.textContent === UPLOAD_GOES_ON_TEXT);
  assert.equal(signOut(), "Sign out and stop the upload");
  assert.equal(goesOn(), true);
  assert.equal(last().textContent, "Stop the upload");
  assert.equal(last().dataset.variant, "critical");
  last().click();

  isUploading = false;
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(last().textContent, "Close");
  assert.equal(signOut(), "Sign out");
  assert.equal(goesOn(), false);
  assert.notEqual(last().dataset.variant, "critical");
  last().click();
  assert.deepEqual(did, ["stopped", "put away"]);
  cover.hide();
});

test("putting the upload window away keeps a finished upload, × doesn't", () => {
  const doc = makePage();
  const upload = Object.assign(new UploadModal({ getCurrentPubkey: () => "pk1" }), {
    root: doc.getElementById("uploadModal"),
    setGlobalModalState: () => {},
    videoUploadState: { status: "uploading" },
    thumbnailUploadState: { status: "idle" },
    videoUploadId: 1,
    thumbnailUploadId: 1,
    sourceSections: {},
  });
  assert.equal(upload.isUploading(), true);
  upload.videoUploadState = { status: "complete", url: "https://a.example/v.mp4" };
  assert.equal(upload.isUploading(), false);
  upload.putAway();
  assert.equal(upload.root.classList.contains("hidden"), true);
  assert.equal(upload.videoUploadState.url, "https://a.example/v.mp4");
  upload.close();
  assert.equal(upload.videoUploadState.url, "");
});

test("Escape and a press beside don't close what nobody can see", () => {
  const doc = makePage();
  const { KeyboardEvent } = doc.defaultView;
  const did = [];
  doc.addEventListener("keydown", () => did.push("escape"), true);
  const upload = doc.getElementById("uploadModal");
  upload.addEventListener("click", () => did.push("beside"));
  const escape = () =>
    doc.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  const cover = createAccountCover(doc);
  cover.show({ onEscape: () => did.push("unlock form") });
  escape();
  upload.click();
  assert.deepEqual(did, ["unlock form"]);

  upload.classList.add("hidden");
  escape();
  assert.deepEqual(did, ["unlock form", "escape"], "others may close");
  cover.hide();
  upload.classList.remove("hidden");
  escape();
  upload.click();
  assert.deepEqual(did.slice(2), ["escape", "beside"]);
});

test("signing out closes the open windows, but no hidden one and no video", () => {
  const doc = makePage();
  let closed = 0;
  doc.querySelector(".modal-close").addEventListener("click", () => (closed += 1));
  closeAccountWindows(doc);
  doc.getElementById("uploadModal").classList.add("hidden");
  closeAccountWindows(doc);
  assert.equal(closed, 1);
});
