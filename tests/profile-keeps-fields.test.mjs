// Editing one's profile keeps everything that wasn't changed. These tests press
// the form's own buttons, with stand-in relays in this process and made-up keys.
import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { readFile } from "node:fs/promises";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as NostrTools from "nostr-tools";

globalThis.window ??= globalThis;
window.NostrTools = NostrTools;
const { nostrClient } = await import("../js/nostrClientFacade.js");
const { setActiveSigner, clearActiveSigner } = await import("../js/nostr/client.js");
const { relayManager } = await import("../js/relayManager.js");
const { ProfileEditController } = await import("../js/ui/profileModal/ProfileEditController.js");
const template = await readFile(new URL("../components/profile-modal.html", import.meta.url), "utf8");

const { finalizeEvent, generateSecretKey, getPublicKey, matchFilters } = NostrTools;
const [ONE, TWO, THREE] = ["one", "two", "three"].map((name) => `wss://${name}.example`);
const OLD = 1700000000;
// Written the way other apps do: own order, own spacing, fields bitvid doesn't know.
const CONTENT =
  '{"name":"sam", "display_name":"Sam Example","about":"hi\\u0021","nip05":"sam@example.com",' +
  ' "lud16":"sam@pay.example","bot": false,"constructor":"x","birthday":{"year":1990, "month":1},"big":12345678901234567890.10,"picture":"https://example.com/p.png"}';
const TAGS = [["alt", "a profile"], ["i", "github:sam", "123"]];

let relays; // url -> { up, events }
let secret;
let me;
let form;
const saved = {};

const sign = (content = CONTENT, created_at = OLD, { tags = TAGS, key = secret, kind = 0 } = {}) =>
  JSON.parse(JSON.stringify(finalizeEvent({ kind, content, tags, created_at }, key)));
const hold = (url, event) => {
  const { events } = relays[url];
  const index = events.findIndex(({ kind, pubkey }) => kind === event.kind && pubkey === event.pubkey);
  if (index < 0) events.push(event);
  else if (events[index].created_at < event.created_at) events[index] = event;
};
const sent = () => relays[ONE].sent;
const input = (name) => document.getElementById(`edit${name}Input`);
const saveButton = () => document.getElementById("editSaveBtn");
const text = (id) => document.getElementById(id).textContent;
const type = (name, value) => {
  input(name).value = value;
  input(name).dispatchEvent(new document.defaultView.Event("input"));
};
const until = async (check, what) => {
  for (let i = 0; i < 600 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), what);
};
const openForm = async () => {
  document.getElementById("profileEditBtn").click();
  await until(() => !/Loading/.test(text("editLoadStatus")), "the profile is read");
};
const save = async () => {
  saveButton().click();
  await until(() => saveButton().textContent === "Save Profile", "saving is over");
};
const question = async (label) => {
  await until(() => document.querySelector('[role="dialog"].modal-question, .modal-question'), "the question is open");
  const box = document.querySelector(".modal-question");
  const asked = box.querySelector("p").textContent;
  [...box.querySelectorAll("button")].find((button) => button.textContent === label).click();
  return asked;
};

const pool = {
  ensureRelay: async (url) => {
    if (!relays[url]?.up) throw new Error("connection failed");
    return {
      subscribe(filters, { onevent, oneose }) {
        queueMicrotask(() => {
          relays[url].events.filter((event) => matchFilters(filters, event)).forEach((event) => onevent({ ...event }));
          oneose();
        });
        return { close() {} };
      },
    };
  },
  publish: (urls, event) =>
    urls.map(async (url) => {
      if (!relays[url]?.up) throw new Error("connection failed");
      relays[url].sent.push(event);
      hold(url, event);
      return "ok";
    }),
  list: async () => [],
};

beforeEach(async () => {
  secret = generateSecretKey();
  me = getPublicKey(secret);
  relays = Object.fromEntries([ONE, TWO, THREE].map((url) => [url, { up: true, events: [], sent: [] }]));
  const { window: dom } = new JSDOM(template);
  for (const key of ["document", "HTMLElement"]) {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: dom[key], configurable: true, writable: true });
  }
  saved.client = { pool: nostrClient.pool, relays: nostrClient.relays, writeRelays: nostrClient.writeRelays, pubkey: nostrClient.pubkey };
  saved.entries = relayManager.getEntries();
  Object.assign(nostrClient, { pool, relays: [ONE, TWO, THREE], writeRelays: [ONE, TWO, THREE], pubkey: me });
  relayManager.setEntries([ONE, TWO, THREE].map((url) => ({ url, mode: "both" })), { allowEmpty: false, updateClient: false });
  setActiveSigner({ type: "nsec", pubkey: me, signEvent: async (event) => finalizeEvent({ ...event }, secret) });
  const said = [];
  form = {
    said,
    kept: null,
    account: me,
    normalizeHexPubkey: (value) => value,
    getActivePubkey: () => form.account,
    services: {
      getProfileCacheEntry: () => form.kept && { profile: form.kept },
      nostrClient: { handleEvent() {}, signAndPublishEvent: async (event) => {
        const signedEvent = sign(event.content, event.created_at, { tags: event.tags });
        await Promise.all(pool.publish([ONE, TWO, THREE], signedEvent));
        return { signedEvent };
      } },
    },
    showSuccess: (message) => said.push(message),
    showError: (message) => said.push(message),
    selectPane() {},
    renderSavedProfiles() {},
  };
  const controller = new ProfileEditController(form);
  controller.cacheDomReferences();
  controller.registerEventListeners();
});

afterEach(() => {
  clearActiveSigner();
  Object.assign(nostrClient, saved.client);
  relayManager.setEntries(saved.entries, { allowEmpty: true, updateClient: false });
  for (const key of ["document", "HTMLElement"]) {
    if (saved[key]) Object.defineProperty(globalThis, key, saved[key]);
    else delete globalThis[key];
  }
});

const everywhere = (event) => [ONE, TWO, THREE].forEach((url) => hold(url, event));
// The browser's own copy of it, as bitvid keeps it.
const KEPT = { name: "Sam Example", picture: "https://example.com/p.png", about: "hi!", lud16: "sam@pay.example" };

test("the display name stays when something else is changed", async () => {
  everywhere(sign());
  form.kept = KEPT;
  await openForm();
  type("About", "new");
  await save();
  const now = JSON.parse(sent()[0].content);
  assert.equal(now.about, "new");
  assert.equal(now.display_name, "Sam Example");
  assert.equal(now.name, "sam", "and the name isn't replaced by it");
});

test("the verified name stays", async () => {
  everywhere(sign());
  form.kept = KEPT;
  await openForm();
  type("About", "new");
  await save();
  assert.equal(JSON.parse(sent()[0].content).nip05, "sam@example.com");
});

test("what the form doesn't know is sent again exactly as it was, tags too", async () => {
  everywhere(sign());
  form.kept = KEPT;
  await openForm();
  type("Name", "samuel");
  type("Lud16", "");
  type("Website", "https://example.com/");
  await save();
  const [event] = sent();
  assert.equal(
    event.content,
    CONTENT.replace('"name":"sam"', '"name":"samuel"').replace(' "lud16":"sam@pay.example",', "").replace(/}$/, ',"website":"https://example.com/"}'),
  );
  assert.deepEqual(event.tags, TAGS);
  assert.ok(event.created_at > OLD);
});

test("Save is grey until the profile is there, and while nothing is changed", async () => {
  everywhere(sign());
  form.kept = KEPT;
  document.getElementById("profileEditBtn").click();
  assert.equal(saveButton().disabled, true);
  assert.equal(input("Name").disabled, true);
  saveButton().click();
  await until(() => !/Loading/.test(text("editLoadStatus")), "the profile is read");
  assert.equal(input("DisplayName").value, "Sam Example");
  assert.equal(input("Name").disabled, false);
  assert.equal(saveButton().disabled, true, "nothing is changed yet");
  type("Name", "samuel");
  assert.equal(saveButton().disabled, false);
  type("Name", "sam");
  assert.equal(saveButton().disabled, true, "changed back");
  assert.deepEqual(sent(), []);
});

test("no relay answers: nothing can be saved, and Try again reads it", async () => {
  everywhere(sign());
  form.kept = KEPT;
  for (const relay of Object.values(relays)) relay.up = false;
  await openForm();
  assert.equal(text("editLoadStatus"), "bitvid couldn't load your profile. Nothing was changed. Try again.");
  assert.equal(saveButton().disabled, true);
  saveButton().click();
  for (const relay of Object.values(relays)) relay.up = true;
  assert.deepEqual(sent(), []);
  const retry = document.getElementById("editRetryBtn");
  assert.equal(retry.classList.contains("hidden"), false);
  retry.click();
  await until(() => input("Name").value === "sam", "it's there now");
  assert.equal(retry.classList.contains("hidden"), true);
});

test("a copy with a wrong signature isn't used, a newer genuine one is", async () => {
  hold(ONE, { ...sign('{"name":"wrong"}', OLD + 50), sig: "0".repeat(128) });
  hold(TWO, sign());
  hold(THREE, sign('{"name":"older"}', OLD - 50));
  await openForm();
  assert.equal(input("Name").value, "sam");
  type("About", "new");
  await save();
  assert.equal(JSON.parse(sent()[0].content).display_name, "Sam Example");
});

test("only a wrong copy: it counts as not there", async () => {
  everywhere({ ...sign(), sig: "0".repeat(128) });
  form.kept = KEPT;
  await openForm();
  assert.equal(input("Name").value, "");
  assert.match(text("editLoadStatus"), /couldn't load your profile/);
});

test("another app changed another field meanwhile: both changes are kept", async () => {
  everywhere(sign());
  await openForm();
  everywhere(sign(CONTENT.replace("Sam Example", "Sam Newer"), OLD + 10));
  type("About", "new");
  await save();
  const now = JSON.parse(sent()[0].content);
  assert.equal(now.about, "new");
  assert.equal(now.display_name, "Sam Newer");
});

test("another app changed the same field: the form says so and saves nothing by itself", async () => {
  everywhere(sign());
  await openForm();
  everywhere(sign(CONTENT.replace('"hi\\u0021"', '"from elsewhere"'), OLD + 10));
  type("About", "mine");
  await save();
  assert.deepEqual(sent(), []);
  assert.match(text("editStatusText"), /Another app changed your profile.*About is now "from elsewhere"\. Nothing was saved/);
  assert.equal(input("About").value, "mine");
  await save();
  assert.equal(JSON.parse(sent()[0].content).about, "mine");
});

test("the relays are gone by the time of saving: nothing is sent, the text stays", async () => {
  everywhere(sign());
  await openForm();
  type("About", "new");
  for (const relay of Object.values(relays)) relay.up = false;
  await save();
  assert.deepEqual(sent(), []);
  assert.match(text("editStatusText"), /couldn't load your profile. Nothing was changed/);
  assert.equal(input("About").value, "new");
});

test("somebody new writes a first profile without a question", async () => {
  await openForm();
  assert.match(text("editLoadStatus"), /no profile yet/);
  type("Name", "sam");
  await save();
  assert.equal(sent()[0].content, '{"name":"sam"}');
});

test("an account from before without a profile is asked first", async () => {
  hold(ONE, sign("", OLD, { kind: 3, tags: [] }));
  await openForm();
  type("Name", "sam");
  saveButton().click();
  assert.equal(await question("Cancel"), "None of your relays has a profile of yours. Start a new one?");
  await until(() => !saveButton().disabled, "back at the form");
  assert.deepEqual(sent(), []);
  saveButton().click();
  await question("Start a new one");
  await until(() => sent().length === 1, "it's saved");
});

test("a relay is silent and none has a profile: asked first, and the silent one isn't written to", async () => {
  hold(ONE, sign("", OLD, { kind: 3, tags: [] }));
  hold(TWO, sign());
  relays[TWO].up = false;
  await openForm();
  type("Name", "new");
  saveButton().click();
  assert.match(await question("No, start now"), /couldn't reach all of your relays. Have you made a profile before/);
  await until(() => sent().length === 1, "it's saved");
  assert.equal(relays[TWO].events[0].content, CONTENT);
});

test("a declined signature sends nothing, and no other key signs instead", async () => {
  everywhere(sign());
  setActiveSigner({ type: "nsec", pubkey: me, signEvent: async () => Promise.reject(new Error("declined")) });
  await openForm();
  type("About", "new");
  await save();
  assert.deepEqual(sent(), []);
  assert.match(form.said[0], /^Failed to save profile/);
  assert.equal(input("About").value, "new");
});

test("another account signs in while the form is open: the first one's text isn't saved for it", async () => {
  everywhere(sign());
  await openForm();
  type("About", "new");
  form.account = getPublicKey(generateSecretKey());
  await save();
  await until(() => !/Loading/.test(text("editLoadStatus")), "read for the other account");
  assert.deepEqual(sent(), []);
  assert.equal(input("About").value, "");
});
