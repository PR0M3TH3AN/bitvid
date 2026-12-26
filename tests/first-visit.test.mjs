import "./test-helpers/only-this-machine.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { refused } from "./test-helpers/only-this-machine.mjs";

const { window } = new JSDOM("<!doctype html><body></body>", { url: "https://bitvid.example" });
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;

const { ProfileAdminController } = await import("../js/ui/profileModal/ProfileAdminController.js");

const settled = () => new Promise((resolve) => setImmediate(resolve));

function start(hydrated) {
  const said = [];
  const errors = [];
  let answer;
  const controller = Object.create(ProfileAdminController.prototype);
  controller.mainController = {
    navButtons: {},
    panes: {},
    showStatus: (message) => said.push(message),
    showError: (message) => errors.push(message),
    services: {
      getCurrentUserNpub: () => "",
      accessControl: { isHydrated: () => hydrated },
    },
  };
  controller.renderer = { setAdminLoading() {}, clearAdminLists() {} };
  controller.runAdminMutation = () => new Promise((resolve) => (answer = resolve));
  const done = controller.refreshAdminPaneState();
  return { said, errors, done, answer: (result) => answer(result) };
}

test("a first visit that loads quickly says nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const visit = start(false);
  t.mock.timers.tick(3999);
  visit.answer({ ok: true });
  await visit.done;
  t.mock.timers.tick(60000);
  assert.deepEqual(visit.said, []);
});

test("one that takes long says that videos are loading, until they are", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const visit = start(false);
  t.mock.timers.tick(4000);
  assert.deepEqual(visit.said, ["Loading videos…"]);
  visit.answer({ ok: true });
  await visit.done;
  assert.deepEqual(visit.said, ["Loading videos…", null]);
});

test("the line goes too when the lists can't be loaded", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const visit = start(false);
  t.mock.timers.tick(4000);
  visit.answer({ ok: false, error: new Error("no answer") });
  await visit.done;
  assert.deepEqual(visit.said, ["Loading videos…", null]);
  assert.equal(visit.errors.length, 1);
});

test("a later visit has its lists already and says nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const visit = start(true);
  t.mock.timers.tick(60000);
  visit.answer({ ok: true });
  await visit.done;
  assert.deepEqual(visit.said, []);
});

test("the welcome window names no waiting time, and the update button waits behind it", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.doesNotMatch(read("components/disclaimer.html"), /seconds/);
  assert.match(
    read("css/tailwind.source.css"),
    /html\.modal-open \.site-update-notice \{\s*display: none;/
  );
});

test("nothing left this machine", async () => {
  await settled();
  assert.deepEqual(refused, []);
});
