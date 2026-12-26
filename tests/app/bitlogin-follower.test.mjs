// Scenario (SCN-bitlogin-follower):
//   Given somebody signed in to bitvid through BitLogin,
//   When they sign out, lock, unlock or go on to another account in its form,
//   Then the page follows, and an account signed in another way is left alone.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  createBitloginFollower,
  SIGNED_OUT_TEXT,
  WRONG_TRIES_SIGN,
  WRONG_TRIES_TEXT,
} from "../../js/app/bitloginFollower.js";
import { createBitloginAdapter } from "../../js/nostr/adapters/bitloginAdapter.js";
import { queueSignEvent } from "../../js/nostr/signRequestQueue.js";

const FIRST = "a".repeat(64);
const SECOND = "b".repeat(64);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// Reports as the form does: the event first, the new screen right after it.
function makeWidget() {
  const widget = {
    screen: "dashboard",
    lock: { on: true, locked: false },
    account: "",
    logouts: 0,
    signEvent: async (event) => {
      if (!widget.account) throw new Error("No identity is unlocked");
      return { ...event, pubkey: widget.account };
    },
    logout: async () => {
      widget.logouts += 1;
      widget.report("signed out");
    },
  };
  return widget;
}

function makePage({ signedInWith = "bitlogin", here = "", signInOpen = false, accept = () => true } = {}) {
  const widget = makeWidget();
  const done = [];
  const page = {
    widget,
    done,
    here,
    provider: here ? { [here]: signedInWith } : {},
    signInOpen,
    covered: false,
    notice: null,
    session: null,
    later: null,
    waits: [],
  };
  const follower = createBitloginFollower({
    widget,
    activePubkey: () => page.here,
    cameWithBitlogin: (pubkey) => page.provider[pubkey] === "bitlogin",
    verify: async (event) => event.detail.publicKey,
    createSigner: (pubkey, onSignWaits) =>
      createBitloginAdapter(widget, pubkey, { onSignWaits }),
    signIn: async (session) => {
      if (!accept(session.pubkey)) return false;
      done.push(`in ${session.pubkey[0]}`);
      page.here = session.pubkey;
      page.provider[session.pubkey] = "bitlogin";
      page.session = session;
      return true;
    },
    keepForLater: (session) => (page.later = session),
    signOut: async ({ feed }) => {
      done.push(`out ${page.here[0]} feed ${feed}`);
      page.here = "";
      // As bitvid's own sign-out does it.
      await page.session?.signer.destroy();
    },
    cover: {
      show: (handlers) => ((page.covered = true), (page.cover = handlers)),
      hide: () => (page.covered = false),
    },
    notice: {
      show: (text, options) => (page.notice = { text, ...options }),
      hide: () => (page.notice = null),
    },
    signInWindow: {
      isOpen: () => page.signInOpen,
      open: () => (page.signInOpen = true),
      close: () => (page.signInOpen = false),
    },
    log: (error) => assert.fail(error),
    wait: () => new Promise((resolve) => page.waits.push(resolve)),
  });
  page.tick = async () => {
    page.waits.splice(0).forEach((resolve) => resolve());
    await settle();
  };
  page.follower = follower;
  widget.report = (what, detail) => {
    if (what === "in") {
      widget.account = detail;
      follower.onLogin({ detail: { publicKey: detail } });
      widget.screen = "dashboard";
      widget.lock.locked = false;
      return;
    }
    widget.account = "";
    follower.onLogout({ detail });
    widget.screen = what === "locked" ? "unlock" : "welcome";
    widget.lock.locked = what === "locked";
  };
  return page;
}

async function signedInPage(options) {
  const page = makePage(options);
  page.widget.report("in", FIRST);
  await settle();
  page.done.length = 0;
  return page;
}

test("a sign-out in BitLogin signs out here, with one line and a way back", async () => {
  const page = await signedInPage();
  page.widget.report("signed out");
  await settle();

  assert.deepEqual(page.done, ["out a feed later"]);
  assert.equal(page.notice.text, SIGNED_OUT_TEXT);
  assert.equal(page.notice.button, "Sign in");
  page.notice.onPress();
  assert.equal(page.signInOpen, true);
  assert.equal(page.widget.logouts, 0, "BitLogin did it, it isn't told again");
});

for (const [name, detail] of [
  ["the form shows it", undefined],
  ["the event says it", { locked: true }],
]) {
  test(`a lock covers and clears nothing (${name})`, async () => {
    const page = await signedInPage();
    page.widget.report("locked", detail);
    if (detail) page.widget.screen = undefined;
    await settle();

    assert.equal(page.covered, true);
    assert.deepEqual(page.done, []);
    assert.equal(page.here, FIRST);
    assert.equal(page.widget.logouts, 0, "a lock never becomes a sign-out");

    page.widget.report("in", FIRST);
    await settle();
    assert.equal(page.covered, false);
    assert.deepEqual(page.done, [], "no second sign-in");
  });
}

test("what has to be signed while locked is signed once it is open", async () => {
  const page = await signedInPage();
  const signer = page.session.signer;
  page.widget.report("locked");
  await settle();

  let signed = null;
  const signing = queueSignEvent(signer, { kind: 1 }, { timeoutMs: 20 }).then(
    (event) => (signed = event),
  );
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(signed, null);
  assert.match(page.notice.text, /locked/);

  page.widget.report("in", FIRST);
  await signing;
  assert.equal(signed.pubkey, FIRST);
  assert.equal(page.notice, null);
});

test("a lock that closed by itself is noticed when something is signed", async () => {
  const page = await signedInPage();
  page.widget.account = "";
  page.widget.noticeLocked = async () => page.widget.report("locked");

  const signing = page.session.signer.signEvent({ kind: 1 });
  await settle();
  assert.equal(page.covered, true);

  delete page.widget.noticeLocked;
  page.widget.report("in", FIRST);
  assert.equal((await signing).pubkey, FIRST);
});

test("another account: the first is signed out before the next comes in", async () => {
  const page = await signedInPage();
  const first = page.session.signer;
  // Both in one go, as the form does it.
  page.widget.report("signed out");
  page.widget.report("in", SECOND);
  const late = first.signEvent({ kind: 1 });
  await assert.rejects(late, { code: "signer-disconnected" });
  await settle();

  assert.deepEqual(page.done, ["out a feed skip", "in b"]);
  assert.equal(page.notice, null);
  assert.equal(page.widget.logouts, 0, "the next one stays signed in");
  assert.equal((await page.session.signer.signEvent({ kind: 1 })).pubkey, SECOND);
});

test("a signature that was asked for before the change is thrown away after it", async () => {
  const page = await signedInPage();
  let answer;
  page.widget.signEvent = () => new Promise((resolve) => (answer = resolve));
  const signing = page.session.signer.signEvent({ kind: 1 });
  await settle();
  page.widget.report("signed out");
  page.widget.report("in", SECOND);
  answer({ kind: 1, pubkey: SECOND });
  await assert.rejects(signing, { code: "signer-disconnected" });
});

test("another account after a lock: the first one's things go too", async () => {
  const page = await signedInPage();
  page.widget.report("locked");
  await settle();
  page.widget.report("in", SECOND);
  await settle();
  assert.deepEqual(page.done, ["out a feed skip", "in b"]);
  assert.equal(page.covered, false);
});

test("somebody signed in with an extension isn't touched", async () => {
  const page = makePage({ here: FIRST, signedInWith: "nip07" });
  page.widget.report("in", SECOND);
  await settle();
  assert.equal(page.later.pubkey, SECOND, "still there to choose");
  page.widget.report("locked");
  await settle();
  page.widget.report("in", SECOND);
  await settle();
  page.widget.report("signed out");
  await settle();

  assert.deepEqual(page.done, []);
  assert.equal(page.here, FIRST);
  assert.equal(page.covered, false);
  assert.equal(page.notice, null);
  assert.equal(page.later, null);
});

test("with the sign-in window open, BitLogin's account does replace another", async () => {
  const page = makePage({ here: FIRST, signedInWith: "nip07", signInOpen: true });
  page.widget.report("in", SECOND);
  await settle();
  assert.deepEqual(page.done, ["in b"]);
  assert.equal(page.signInOpen, false);
});

test("an account changed to an extension keeps nothing of BitLogin's lock", async () => {
  const page = await signedInPage();
  page.widget.report("locked");
  await settle();
  page.here = SECOND;
  page.provider[SECOND] = "nip07";
  await page.tick();
  assert.equal(page.covered, false);
  assert.deepEqual(page.done, []);
});

test("locked when the page opens: covered as well, and open after the PIN", async () => {
  const page = makePage({ here: FIRST });
  page.widget.lock = { on: true, locked: true };
  page.widget.screen = "unlock";
  void page.follower.lookAtStart();
  await settle();
  assert.equal(page.covered, true);

  page.widget.report("in", FIRST);
  await settle();
  assert.equal(page.covered, false);
  assert.deepEqual(page.done, ["in a"], "now it has a signer");
});

test("a lock on other accounts doesn't cover this one", async () => {
  const page = makePage({ here: FIRST });
  page.widget.lock = { on: true, locked: true };
  page.widget.screen = "unlock";
  page.widget.accounts = [{ pubkey: SECOND }];
  void page.follower.lookAtStart();
  await settle();
  assert.equal(page.covered, false);
});

test("too many wrong PINs: signed out here too", async () => {
  const page = await signedInPage();
  page.widget.report("locked");
  await settle();
  // Forgotten without an event.
  page.widget.lock = null;
  page.widget.screen = "welcome";
  page.widget.errorMessage = `${WRONG_TRIES_SIGN}. Sign in again.`;
  await page.tick();
  assert.deepEqual(page.done, ["out a feed later"]);
  assert.equal(page.covered, false);
  assert.equal(page.notice.text, WRONG_TRIES_TEXT);
});

test("a lock that ends without a reason: the line names none", async () => {
  const page = await signedInPage();
  page.widget.report("locked");
  await settle();
  page.widget.lock = null;
  page.widget.screen = "welcome";
  await page.tick();
  assert.equal(page.notice.text, SIGNED_OUT_TEXT);
});

test("the form this site carries still begins its sentence so", () => {
  const form = readFileSync(new URL("../../vendor/bitlogin/bitlogin.js", import.meta.url), "utf8");
  assert.ok(form.includes(`errorMessage = "${WRONG_TRIES_SIGN}`));
});

test("'Sign out' on the cover signs out here and in BitLogin", async () => {
  const page = await signedInPage();
  page.widget.report("locked");
  await settle();
  page.cover.onSignOut();
  await settle();
  assert.deepEqual(page.done, ["out a feed later"]);
  assert.equal(page.widget.logouts, 1);
  assert.equal(page.covered, false);
  assert.equal(page.notice, null);
});

test("bitvid's own sign-out isn't followed a second time", async () => {
  const page = await signedInPage();
  page.here = "";
  await page.session.signer.destroy();
  await settle();
  assert.equal(page.widget.logouts, 1);
  assert.deepEqual(page.done, []);
  assert.equal(page.notice, null);
});

test("an account bitvid doesn't take is signed out of the form again", async () => {
  const page = makePage({ accept: () => false });
  page.widget.report("in", FIRST);
  await settle();
  assert.equal(page.widget.logouts, 1);
  assert.equal(page.here, "");
});
