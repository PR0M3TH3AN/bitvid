// "My Videos" lists the files in the person's storage that it found no video
// for. They are deleted one at a time, after a question that says what happens.
import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const { window } = new JSDOM(
  await readFile(new URL("../components/profile-modal.html", import.meta.url), "utf8"),
  { url: "http://localhost/" },
);
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLButtonElement"]) {
  globalThis[name] = window[name];
}
const { MyVideosController } = await import("../js/ui/profileModal/MyVideosController.js");

const KEYS = ["u/me/one/film.mp4", "u/me/two/film.mp4"];
const plain = (node) => node.textContent.trim().replace(/\s+/g, " ");
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const deleted = [];
const said = [];

const pane = new MyVideosController({
  services: {
    r2Service: {
      resolveConnection: async () => ({ publicBaseUrl: "https://files.example" }),
      listVideoStorageObjects: async () => ({
        ok: true,
        keys: KEYS.filter((key) => !deleted.includes(key)),
      }),
      deleteStorageKeys: async ({ keys }) => {
        deleted.push(...keys);
        return { ok: true, deleted: keys, failed: [] };
      },
    },
  },
  normalizeHexPubkey: (value) => value,
  getActivePubkey: () => "a".repeat(64),
  safeEncodeNpub: () => "npub1me",
  showSuccess: (message) => said.push(message),
  showError: (message) => said.push(message),
});
pane.cacheDomReferences();
pane.registerEventListeners();
await pane.populate();
await settle();
const section = document.getElementById("profileMyVideosOrphans");
const ask = async (answer) => {
  section.querySelector("li button").click();
  await settle();
  const box = document.body.lastElementChild;
  const words = [plain(box.querySelector("p")), ...[...box.querySelectorAll("button")].map(plain)];
  [...box.querySelectorAll("button")].find((button) => plain(button) === answer).click();
  await settle();
  return words;
};

test("the list says that a file may still be in use, and offers one file at a time", () => {
  assert.equal(section.classList.contains("hidden"), false);
  assert.equal(
    plain(section.querySelector("p")),
    "Files in your storage that bitvid found no video for. Some may still be in use, so check before you delete one.",
  );
  assert.deepEqual([...section.querySelectorAll("button")].map(plain), ["Delete file", "Delete file"]);
  assert.doesNotMatch(plain(document.body), /delete all|orphan|safe to|no longer used/i);
});

test("the question says what happens; Keep it keeps the file", async () => {
  assert.deepEqual(await ask("Keep it"), [
    `Delete this file for good? If one of your videos or your profile still uses it, it stops working there. ${KEYS[0]}`,
    "Keep it",
    "Delete file",
  ]);
  assert.deepEqual(deleted, []);
});

test("Delete file takes that one file and no other", async () => {
  await ask("Delete file");
  assert.deepEqual(deleted, [KEYS[0]]);
  assert.deepEqual(said, ["Removed the file from your storage."]);
  assert.deepEqual([...section.querySelectorAll("li span")].map(plain), [KEYS[1]]);
});
