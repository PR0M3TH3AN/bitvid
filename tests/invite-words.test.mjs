import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/setup-localstorage.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

import AuthService from "../js/services/authService.js";
import { accessControl } from "../js/accessControl.js";
import { providers } from "../js/services/authProviders/index.js";
import { setPendingBitloginResult } from "../js/services/authProviders/bitlogin.js";
import { SignerManager } from "../js/nostr/managers/SignerManager.js";

const ACCOUNT = "a".repeat(64);
const INVITE = "BitVid is invite-only for now. Ask for an invite below.";
const BLOCKED = "Your account has been blocked on this platform.";
const LOCKED =
  "This site is temporarily locked down. Only administrators may sign in right now.";

const ask = async (_, { validator }) => validator(ACCOUNT);
const client = {
  loginWithExtension: ({ validator }) => validator(ACCOUNT),
  useStoredRemoteSigner: ({ validator }) => validator(ACCOUNT),
  connectRemoteSigner: ({ validator }) => validator(ACCOUNT),
  derivePrivateKeyFromSecret: async () => ({ privateKey: "1", pubkey: ACCOUNT }),
  registerPrivateKeySigner: ({ validator }) => validator(ACCOUNT),
  unlockStoredSessionActor: ask,
};
const ways = {
  extension: () => providers.nip07.login({ nostrClient: client }),
  "remote signer": () =>
    providers.nip46.login({ nostrClient: client, options: { reuseStored: true } }),
  "saved key": () =>
    providers.nsec.login({
      nostrClient: client,
      options: { unlockStored: true, passphrase: "made up" },
    }),
  BitLogin: () => {
    setPendingBitloginResult({ pubkey: ACCOUNT, signer: { type: "bitlogin" } });
    return providers.bitlogin.login({ nostrClient: client });
  },
  "remote signer from an earlier visit": () =>
    SignerManager.prototype.buildAccessControlValidator()(ACCOUNT),
};

const own = ["canAccess", "isBlacklisted", "isLockdownActive", "waitForReady"];
const refuse = ({ blocked = false, locked = false } = {}) => {
  accessControl.canAccess = () => false;
  accessControl.isBlacklisted = () => blocked;
  accessControl.isLockdownActive = () => locked;
  accessControl.waitForReady = async () => {};
};

afterEach(() => {
  own.forEach((name) => delete accessControl[name]);
  setPendingBitloginResult(null);
});

describe("what an account reads that can't sign in", () => {
  for (const [way, signIn] of Object.entries(ways)) {
    it(`${way}: how to get in, that it is blocked, or that the site is locked`, async () => {
      refuse();
      await assert.rejects(signIn, { message: INVITE });
      refuse({ blocked: true });
      await assert.rejects(signIn, { message: BLOCKED });
      refuse({ locked: true });
      await assert.rejects(signIn, { message: LOCKED });
    });
  }

  it("the last check before the page is opened for an account", () => {
    const service = (blocked) =>
      new AuthService({
        nostrClient: {},
        accessControl: { canAccess: () => false, isBlacklisted: () => blocked },
      });
    const check = (blocked) => () => service(blocked)._checkAccessControl(ACCOUNT, ACCOUNT);
    assert.throws(check(false), { message: INVITE });
    assert.throws(check(true), { message: BLOCKED });
  });

  it("the sign-in window has the way to ask for an invite", async () => {
    const html = await readFile(
      new URL("../components/login-modal.html", import.meta.url),
      "utf8",
    );
    assert.ok(html.indexOf("Need an invite?") > html.indexOf("data-login-providers"));
  });

  it("the form says that it is public before it asks for a contact address", async () => {
    const html = await readFile(
      new URL("../components/iframe_forms/iframe-application-form.html", import.meta.url),
      "utf8",
    );
    const { document } = new JSDOM(html).window;
    const note = document.getElementById("publicNote");
    assert.equal(
      note.textContent.replace(/\s+/g, " ").trim(),
      "Everything you write here is public, your contact address too.",
    );
    const contact = document.getElementById("contactMethod");
    assert.ok(note.compareDocumentPosition(contact) & 4, "the note comes first");
    assert.equal(contact.getAttribute("aria-describedby"), "publicNote");
  });

  it("nothing left this machine", () => assert.deepEqual(refused, []));
});
