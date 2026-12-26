import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  resolveVerifiedBitloginPubkey,
  wireBitloginLogin,
} from "../js/ui/bitloginModalIntegration.js";

const PUBKEY = "a".repeat(64);

test("BitLogin accepts a login identity only when the event and widget worker agree", async () => {
  const widget = { getPublicKey: async () => PUBKEY.toUpperCase() };
  assert.equal(await resolveVerifiedBitloginPubkey(widget, PUBKEY), PUBKEY);
});

test("BitLogin rejects a forged event pubkey even when its claimed account has access", async () => {
  const widget = { getPublicKey: async () => "b".repeat(64) };
  assert.equal(await resolveVerifiedBitloginPubkey(widget, PUBKEY), "");
});

test("BitLogin rejects malformed claims and widgets without a worker-backed public key", async () => {
  assert.equal(await resolveVerifiedBitloginPubkey({}, PUBKEY), "");
  assert.equal(await resolveVerifiedBitloginPubkey({ getPublicKey: async () => PUBKEY }, "npub1nope"), "");
});

test("BitLogin bootstrap safely defers when MutationObserver is unavailable", () => {
  const originalDocument = globalThis.document;
  const originalObserver = globalThis.MutationObserver;
  globalThis.document = {
    body: {},
    defaultView: {},
    getElementById: () => null,
  };
  try {
    delete globalThis.MutationObserver;
    assert.doesNotThrow(() => wireBitloginLogin({ authService: {} }));
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
    if (originalObserver === undefined) delete globalThis.MutationObserver;
    else globalThis.MutationObserver = originalObserver;
  }
});

test("the BitLogin form this site carries shows a lock right after its event", async () => {
  // The page tells a lock from a sign-out by the screen that follows the event.
  // If a newer form does it in another way, this fails and that has to change.
  const { window } = new JSDOM("<body></body>");
  const before = {};
  for (const name of ["window", "document", "HTMLElement", "customElements", "CustomEvent"]) {
    before[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      value: name === "window" ? window : window[name],
      configurable: true,
      writable: true,
    });
  }
  try {
    await import("../vendor/bitlogin/bitlogin.js");
    const Form = window.customElements.get("bitlogin-auth");
    const seen = [];
    const form = {
      session: { publicKey: PUBKEY },
      screen: "dashboard",
      goto: Form.prototype.goto,
      render: () => {},
      releaseSigner: () => {},
      dispatchEvent: (event) => {
        const { type, detail } = event;
        Promise.resolve().then(() =>
          seen.push(type, detail?.locked === true || form.screen === "unlock"),
        );
      },
    };
    Form.prototype.showLocked.call(form);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(seen, ["bitlogin-logout", true]);
  } finally {
    for (const [name, descriptor] of Object.entries(before)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});

test("a sign-out and a lock in the form reach the page", async () => {
  const { window } = new JSDOM(`<body>
    <button id="profileButton"><img id="profileAvatar"></button>
    <div id="notificationPortal"></div>
    <main id="viewContainer"></main>
    <div id="modalContainer">
      <div id="uploadModal"><div class="modal-sheet"><input id="title"></div></div>
      <div id="loginModal" class="hidden"><div id="bitloginWidget"></div></div>
    </div></body>`);
  const originals = [globalThis.document, globalThis.window];
  globalThis.document = window.document;
  globalThis.window = window;
  try {
    const widget = window.document.getElementById("bitloginWidget");
    let account = PUBKEY;
    Object.assign(widget, {
      screen: "welcome",
      lock: { locked: false },
      getPublicKey: async () => account,
    });
    const calls = [];
    const app = {
      pubkey: "",
      authService: {
        cloneSavedProfiles: () => [{ pubkey: PUBKEY, providerId: "bitlogin" }],
        requestLogin: async ({ providerId }) => {
          calls.push(`in with ${providerId}`);
          app.pubkey = PUBKEY;
        },
      },
      requestLogout: async ({ feed }) => {
        calls.push(`out, feed ${feed}`);
        app.pubkey = "";
      },
    };
    wireBitloginLogin(app);
    const tell = async (type, detail, screen) => {
      widget.dispatchEvent(new window.CustomEvent(type, { detail }));
      widget.screen = screen;
      await new Promise((resolve) => setTimeout(resolve, 10));
    };

    await tell("bitlogin-login", { publicKey: PUBKEY }, "dashboard");
    assert.deepEqual(calls, ["in with bitlogin"]);

    const title = window.document.getElementById("title");
    title.value = "Half a na";
    widget.lock.locked = true;
    await tell("bitlogin-logout", undefined, "unlock");
    assert.ok(title.closest("[inert]"));
    assert.equal(calls.length, 1);

    widget.lock.locked = false;
    await tell("bitlogin-login", { publicKey: PUBKEY }, "dashboard");
    assert.equal(title.closest("[inert]"), null);
    assert.equal(title.value, "Half a na");
    assert.equal(calls.length, 1);

    account = "";
    await tell("bitlogin-logout", undefined, "welcome");
    assert.deepEqual(calls, ["in with bitlogin", "out, feed later"]);
    assert.match(
      window.document.getElementById("accountNotice").textContent,
      /You're signed out of BitLogin\.Sign in/,
    );
  } finally {
    [globalThis.document, globalThis.window] = originals;
  }
});
