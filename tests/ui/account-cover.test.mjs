// Scenario (SCN-account-cover):
//   Given BitLogin is locked while a window with typed words is open,
//   When the account is covered and uncovered again,
//   Then nothing of it can be seen or pressed meanwhile, and the words are there.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  closeAccountWindows,
  createAccountCover,
  LOCKED_TEXT,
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
  createAccountCover(doc).show({
    onUnlock: () => pressed.push("unlock"),
    onSignOut: () => pressed.push("sign out"),
  });
  doc.querySelectorAll("#uploadModal .account-cover button").forEach((b) => b.click());
  assert.deepEqual(pressed, ["unlock", "sign out", "closed"]);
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
