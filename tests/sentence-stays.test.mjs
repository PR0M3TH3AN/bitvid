// "This video was deleted by its author." stands where the video would be, so
// it stays until the person goes on.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import NotificationController from "../js/ui/notificationController.js";

const loggers = { userLogger: { error() {} }, devLogger: { log() {} } };
let page;
let box;
let said;
let waits;

beforeEach(() => {
  const { window } = new JSDOM(`
    <div id="portal"><div id="box" class="hidden"></div></div>
    <main><a id="card">Another video</a></main>
    <div role="dialog"><button id="welcome">I Understand</button></div>`);
  waits = [];
  window.setTimeout = (run) => waits.push(run);
  window.clearTimeout = () => {};
  page = window.document;
  box = page.getElementById("box");
  said = new NotificationController({
    portal: page.getElementById("portal"), errorContainer: box, documentRef: page, windowRef: window, loggers,
  });
});
const stands = () => !box.classList.contains("hidden");
const press = (id) => page.getElementById(id).click();

test("it stays, also when the welcome is closed, until the next press on the page", () => {
  said.showError("Deleted", { stays: true });
  assert.equal(waits.length, 0, "no clock takes it away");
  press("welcome");
  assert.ok(stands());
  press("card");
  assert.ok(!stands());
  assert.equal(box.textContent, "");
});

test("it has a button that closes it, and says so to a screen reader", () => {
  said.showError("Deleted", { stays: true });
  const close = box.querySelector("button");
  assert.equal(close.getAttribute("aria-label"), "Close message");
  close.click();
  assert.ok(!stands());
});

test("every other sentence goes by itself as before, also after one that stayed", () => {
  said.showError("Deleted", { stays: true });
  said.showError("Something else");
  assert.equal(box.textContent, "Something else");
  press("card");
  assert.ok(stands(), "a press no longer takes it away");
  waits.forEach((run) => run());
  assert.ok(!stands());
});
