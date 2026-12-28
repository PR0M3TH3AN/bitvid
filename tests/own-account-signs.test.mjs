// What bitvid saves is signed and sealed by the account it belongs to. The
// signers here are made up, and so are the relays: nothing leaves this machine.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import * as NostrTools from "nostr-tools";

const window_ = new JSDOM(
  '<div id="pane"><p id="blockedEmpty">Nobody</p><ul id="blockedList"></ul></div>',
).window;
const { document, HTMLElement } = window_;
Object.assign(globalThis, { document, HTMLElement });
globalThis.window ??= globalThis;
window.NostrTools = NostrTools;

const { finalizeEvent, getPublicKey, matchFilters, nip44 } = NostrTools;
const key = (digits) => Uint8Array.from(Buffer.from(digits.repeat(32), "hex"));
const ANNA = key("7b");
const BEN = key("8c");
const [ANNAS, BENS] = [ANNA, BEN].map((secret) => getPublicKey(secret));
const [ONE, TWO, THREE] = ["1", "2", "3"].map((digit) => digit.repeat(64));
const RELAY = "wss://one.example";
const ASK_TO_SWITCH_BACK =
  "Your Nostr extension is on another account now. Switch it back, then try again.";

const { nostrClient } = await import("../js/nostrClientFacade.js");
const { setActiveSigner, clearActiveSigner } = await import("../js/nostr/client.js");
const { buildExtensionSignerAdapter, resolveActiveSigner } = await import(
  "../js/nostr/signerCapabilities.js"
);
const { createNip07Adapter } = await import("../js/nostr/adapters/nip07Adapter.js");
const { logoutSigner } = await import("../js/nostrClientRegistry.js");
const { queueSignEvent } = await import("../js/nostr/signRequestQueue.js");
const { relayManager } = await import("../js/relayManager.js");
const { profileCache } = await import("../js/state/profileCache.js");
const { subscriptions } = await import("../js/subscriptions.js");
const { userBlocks } = await import("../js/userBlocks.js");
const { HashtagPreferencesService } = await import(
  "../js/services/hashtagPreferencesService.js"
);
const { ProfileBlockListController } = await import(
  "../js/ui/profileModal/ProfileBlockListController.js"
);
const { fetchWatchHistory, updateWatchHistoryList } = await import(
  "../js/nostr/watchHistory.js"
);
const { default: Application } = await import("../js/app.js").catch(() => ({}));
const account = await import("../js/nostr/ownAccount.js").catch(() => ({}));
const { buildZapRequestPayload, signZapRequest } = await import("../js/payments/zapRequests.js");
const { ProfileDirectMessageController } = await import(
  "../js/ui/profileModal/ProfileDirectMessageController.js"
);
const { UploadModal } = await import("../js/ui/components/UploadModal.js");
const { whyNotPublished } = await import("../js/nostr/whyNotSigned.js").catch(() => ({}));
let told; // what the person was told
account.onOtherAccount?.((message) => told.push(message));
account.forgetRefusalOnPress?.(document);
const nextPress = () => document.dispatchEvent(new window_.Event("keydown"));

const conversation = (secret) =>
  nip44.v2.utils.getConversationKey(secret, getPublicKey(secret));
const seal = (secret, value) =>
  nip44.v2.encrypt(JSON.stringify(value), conversation(secret));
const open = (secret, event) => {
  try {
    return JSON.parse(nip44.v2.decrypt(event.content, conversation(secret)));
  } catch {
    return "can't be opened";
  }
};

let now; // whose key the extension holds
let sealed; // how often it sealed something
let asked; // how often it was asked for its account
let events; // what the relay holds
const extension = {
  getPublicKey: async () => {
    asked += 1;
    return getPublicKey(now);
  },
  signEvent: async ({ kind, tags, content, created_at }) =>
    finalizeEvent({ kind, tags, content, created_at }, now),
  nip44: {
    encrypt: async (peer, text) => {
      sealed += 1;
      return nip44.v2.encrypt(text, nip44.v2.utils.getConversationKey(now, peer));
    },
    decrypt: async (peer, text) =>
      nip44.v2.decrypt(text, nip44.v2.utils.getConversationKey(now, peer)),
  },
};
const slot = (e) => `${e.pubkey}:${e.kind}:${e.tags.find((t) => t[0] === "d")?.[1] || ""}`;
const hold = (event) => {
  events = [...events.filter((e) => slot(e) !== slot(event)), event];
};
const pool = {
  ensureRelay: async () => ({
    subscribe(filters, { onevent, oneose }) {
      queueMicrotask(() => {
        events.filter((e) => matchFilters(filters, e)).forEach(onevent);
        oneose();
      });
      return { close() {} };
    },
  }),
  publish: (urls, event) => urls.map(async () => (hold(event), "ok")),
  list: async (_relays, filters) => events.filter((e) => matchFilters(filters, e)),
};
const hidden = (secret, ...people) =>
  finalizeEvent(
    {
      kind: 10000,
      tags: [["encrypted", "nip44_v2"]],
      content: seal(secret, people.map((p) => ["p", p])),
      created_at: 1700000000,
    },
    secret,
  );
const signIn = async (secret, make = buildExtensionSignerAdapter) => {
  now = secret;
  const pubkey = getPublicKey(secret);
  nostrClient.pubkey = pubkey;
  profileCache.setActiveProfile(pubkey);
  setActiveSigner(await make(extension, pubkey));
  return resolveActiveSigner(pubkey);
};
const template = (pubkey) => ({ kind: 1, pubkey, tags: [], content: "hi", created_at: 5 });

beforeEach(() => {
  localStorage.clear();
  events = [];
  told = [];
  sealed = 0;
  asked = 0;
  nextPress();
  window.nostr = extension;
  relayManager.setEntries([{ url: RELAY, mode: "both" }], {
    allowEmpty: false,
    updateClient: false,
  });
  Object.assign(nostrClient, {
    pool,
    relays: [RELAY],
    writeRelays: [RELAY],
    ensureExtensionPermissions: async () => ({ ok: true }),
    fetchListIncrementally: async ({ kind, pubkey, dTag }) =>
      events.filter(
        (e) =>
          e.kind === kind &&
          e.pubkey === pubkey &&
          (!dTag || e.tags.some((t) => t[0] === "d" && t[1] === dTag)),
      ),
  });
  [ANNAS, BENS].forEach(logoutSigner);
  clearActiveSigner();
  profileCache.memoryCache.clear();
  userBlocks.reset();
  userBlocks.activePubkey = null;
  userBlocks.ensureBlockListSubscription = () => null;
});

after(() => assert.deepEqual(refused, [], "nothing left this machine"));

for (const [name, make] of [
  ["the extension", buildExtensionSignerAdapter],
  ["the extension's adapter", createNip07Adapter],
]) {
  test(`${name}: only its own account's signature is used`, async () => {
    const signer = await signIn(ANNA, (ext, preloadedPubkey) =>
      make === createNip07Adapter ? make(ext, { preloadedPubkey }) : make(ext, preloadedPubkey),
    );
    assert.equal((await signer.signEvent(template(ANNAS))).pubkey, ANNAS);
    now = BEN;
    nextPress();
    for (const press of [
      () => signer.signEvent(template(ANNAS)),
      () => queueSignEvent(signer, template(ANNAS)),
      () => signer.nip44Encrypt(ANNAS, "text"),
    ]) {
      await assert.rejects(press, {
        code: "signer-other-account",
        message: ASK_TO_SWITCH_BACK,
      });
    }
    assert.equal(sealed, 0, "asked before anything is sealed");
    now = ANNA;
    nextPress();
    assert.equal((await signer.signEvent(template(ANNAS))).pubkey, ANNAS);
    assert.ok(await signer.nip44Encrypt(ANNAS, "text"));
  });
}

test("a remote signer: only its own account's signature is used", async () => {
  setActiveSigner({
    type: "nip46",
    pubkey: ANNAS,
    signEvent: async (event) => finalizeEvent({ ...event }, BEN),
  });
  await assert.rejects(resolveActiveSigner(ANNAS).signEvent(template(ANNAS)), {
    message: "Your signer is on another account now. Switch it back, then try again.",
  });
});

test("nobody signs what belongs to another account", async () => {
  let asked = 0;
  setActiveSigner({
    type: "nsec",
    pubkey: BENS,
    signEvent: async (event) => {
      asked += 1;
      return finalizeEvent({ ...event }, BEN);
    },
  });
  await assert.rejects(resolveActiveSigner(ANNAS).signEvent(template(ANNAS)), {
    message: "You're signed in with another account now. Reload the page, then try again.",
  });
  assert.equal(asked, 0);
  assert.equal((await resolveActiveSigner(BENS).signEvent(template(BENS))).pubkey, BENS);
});

const people = (secret) => {
  const list = open(secret, events.find((e) => e.pubkey === getPublicKey(secret)));
  return Array.isArray(list) ? list.map((tag) => tag[1]).sort() : list;
};

test("hiding somebody changes nobody else's list", async () => {
  hold(hidden(ANNA, ONE));
  hold(hidden(BEN, TWO));
  await signIn(ANNA);
  await userBlocks.addBlock(TWO, ANNAS);
  assert.deepEqual([people(ANNA), people(BEN)], [[ONE, TWO], [TWO]]);
  const before = [...events];

  now = BEN;
  nextPress();
  await assert.rejects(userBlocks.addBlock(THREE, ANNAS));
  assert.deepEqual(events, before, "both lists are as they were");
  assert.equal(userBlocks.isBlocked(THREE), false, "and it isn't shown as done");

  now = ANNA;
  nextPress();
  await userBlocks.addBlock(THREE, ANNAS);
  assert.deepEqual([people(ANNA), people(BEN)], [[ONE, TWO, THREE], [TWO]]);
});

const afterReload = (secret) => {
  now = secret;
  nostrClient.pubkey = ANNAS;
  profileCache.setActiveProfile(ANNAS);
};

for (const [name, begin] of [
  ["the first press of a visit", async () => signIn(ANNA)],
  ["a press after a reload", async () => afterReload(ANNA)],
]) {
  test(`${name}: refused with the reason, and right once the extension is back`, async () => {
    hold(hidden(ANNA, ONE));
    hold(hidden(BEN, TWO));
    const before = [...events];
    await begin();
    now = BEN;
    nextPress();
    await assert.rejects(userBlocks.addBlock(THREE, ANNAS), { message: ASK_TO_SWITCH_BACK });
    assert.ok(told.length && told.every((text) => text === ASK_TO_SWITCH_BACK));
    assert.deepEqual(events, before);
    assert.equal(userBlocks.isBlocked(THREE), false);

    now = ANNA;
    nextPress();
    await userBlocks.addBlock(THREE, ANNAS);
    assert.deepEqual([people(ANNA), people(BEN)], [[ONE, THREE], [TWO]]);
  });
}

test("looking for a signer in the background tells nobody", async () => {
  afterReload(BEN);
  assert.equal((await nostrClient.ensureActiveSignerForPubkey(ANNAS)) ?? null, null);
  assert.deepEqual(told, []);
});

const PRESSES = {
  "a film": () =>
    nostrClient.publishVideo(
      { title: "Film", url: "https://films.example/a.mp4", description: "", mode: "live" },
      ANNAS,
    ),
  "a comment": () =>
    nostrClient.publishVideoComment(
      { videoEventId: ONE, videoDefinitionAddress: `30078:${BENS}:a`, rootKind: "30078", rootAuthorPubkey: BENS },
      { content: "Nice" },
    ),
  "a message": () =>
    nostrClient.sendDirectMessage(NostrTools.nip19.npubEncode(BENS), "Hi", null, {
      useNip17: true,
      recipientRelayHints: [RELAY],
      senderRelayHints: [RELAY],
    }),
};
for (const [name, press] of Object.entries(PRESSES)) {
  for (const [when, begin] of [
    ["while the page is open", () => signIn(ANNA)],
    ["after a reload", () => afterReload(ANNA)],
  ]) {
    test(`${name}, ${when}: nothing goes out in another name`, async () => {
      await begin();
      now = BEN;
      nextPress();
      const result = await press().catch((error) => ({ ok: false, error }));
      assert.equal(result.ok, false);
      assert.notEqual(result.error, "auth-required");
      assert.deepEqual(events, []);
      assert.ok(told.length && told.every((text) => text === ASK_TO_SWITCH_BACK));

      now = ANNA;
      nextPress();
      await press();
      assert.ok(events.length > 0, "and the next press works");
      if (name !== "a message") {
        assert.deepEqual([...new Set(events.map((e) => e.pubkey))], [ANNAS]);
      }
    });
  }
}

test("a tip's request isn't signed by another account", async () => {
  const signer = await signIn(ANNA);
  const request = buildZapRequestPayload({
    senderPubkey: ANNAS, recipientPubkey: BENS, relays: [RELAY], amountSats: 21, lnurl: "lnurl1x",
  });
  now = BEN;
  nextPress();
  await assert.rejects(signZapRequest(request, signer), { message: ASK_TO_SWITCH_BACK });
  now = ANNA;
  nextPress();
  assert.equal((await signZapRequest(request, signer)).pubkey, ANNAS);
});

const extensionThat = (signEvent) =>
  signIn(ANNA, (ext, pubkey) => buildExtensionSignerAdapter({ ...ext, signEvent }, pubkey));
const sayingNo = async () => Promise.reject(new Error("User rejected"));
const reasonOf = async (press) => {
  const result = await press().catch((details) => ({ details }));
  return whyNotPublished(result.reason || result.details, "Try again later.");
};

test("somebody who declines doesn't publish under another name either", async () => {
  await extensionThat(sayingNo);
  await assert.rejects(PRESSES["a film"]());
  assert.deepEqual(events, []);
});

test("after a \"no\" the person reads what happened, and nothing is out", async () => {
  for (const [signEvent, sentence] of [
    [sayingNo, "You declined in your signer. Nothing was published."],
    [
      async () => Promise.reject(new Error("Request timed out")),
      "Your signer didn't answer. Nothing was published. Try again.",
    ],
    [async () => Promise.reject(new Error("Oops")), "Nothing was published. Try again."],
  ]) {
    await extensionThat(signEvent);
    for (const name of ["a film", "a comment", "a message"]) {
      assert.equal(await reasonOf(PRESSES[name]), sentence, name);
    }
    assert.deepEqual(events, []);
  }
});

test("a message says it in its own words", async () => {
  await extensionThat(sayingNo);
  const { error, reason } = await PRESSES["a message"]();
  const describe = ProfileDirectMessageController.prototype.describeDirectMessageSendError;
  assert.equal(describe(error, reason), "You declined in your signer. Your message wasn't sent.");
  assert.equal(describe("publish-failed"), describe("publish-failed", new Error("rejected")));
});

test("when the relays are the reason, the signer isn't blamed", async () => {
  await signIn(ANNA);
  nostrClient.pool = {
    ...pool,
    publish: (urls) => urls.map(async () => Promise.reject(new Error("blocked: rejected"))),
  };
  assert.equal(await reasonOf(PRESSES["a film"]), "Try again later.");
});

test("a film that is signed is out, also when its second entry is declined", async () => {
  let signed = 0;
  await extensionThat(async (event) => ((signed += 1) > 1 ? sayingNo() : extension.signEvent(event)));
  assert.equal((await PRESSES["a film"]()).pubkey, ANNAS);
  assert.deepEqual(events.map((e) => [e.kind, e.pubkey]), [[30078, ANNAS]]);
});

test("views don't say who watched, before and after signing in", async () => {
  const view = (digit) =>
    nostrClient.recordVideoView({ type: "a", value: `30078:${BENS}:${digit}` }, { relays: [RELAY] });
  nostrClient.pubkey = "";
  assert.ok((await view("one")).ok);
  await signIn(ANNA);
  assert.ok((await view("two")).ok);
  const authors = events.map((e) => e.pubkey);
  assert.equal(new Set(authors).size, 2);
  assert.ok(!authors.includes(ANNAS));
  assert.ok(events.every((e) => NostrTools.verifyEvent(e)));
});

test("a message's envelope doesn't say who wrote it, the letter inside does", async () => {
  await signIn(ANNA);
  assert.ok((await PRESSES["a message"]()).ok);
  const envelope = events.find((e) => e.tags.some((t) => t[0] === "p" && t[1] === BENS));
  assert.equal(envelope.kind, 1059);
  assert.ok(!events.some((e) => e.pubkey === ANNAS));
  const read = (event) =>
    JSON.parse(nip44.v2.decrypt(event.content, nip44.v2.utils.getConversationKey(BEN, event.pubkey)));
  const letter = read(envelope);
  assert.equal(letter.pubkey, ANNAS);
  assert.ok(NostrTools.verifyEvent(letter));
  assert.equal(asked, 1, "one press, one question to the extension");
});

test("only a visitor's repost or mirror uses the page's own key", async () => {
  hold(finalizeEvent({ ...template(BENS), kind: 30078, tags: [["d", "a"]] }, BEN));
  const [film] = events;
  const press = () => [
    nostrClient.repostEvent(film.id, { pointer: ["e", film.id, RELAY], authorPubkey: BENS }),
    nostrClient.mirrorVideoEvent(film.id, { url: "https://films.example/a.mp4" }),
  ];
  nostrClient.rawEvents.set(film.id, film);
  nostrClient.pubkey = "";
  clearActiveSigner();
  for (const result of await Promise.all(press())) {
    assert.ok(result.ok, result.error);
    assert.notEqual(result.event.pubkey, ANNAS);
  }
  await assert.rejects(nostrClient.signAndPublishEvent(template("")), { code: "signer-missing" });

  await extensionThat(sayingNo);
  const before = events.length;
  for (const result of await Promise.all(press())) {
    assert.equal(result.error, "signing-failed");
  }
  // The account changed while something was on its way.
  await assert.rejects(nostrClient.signAndPublishEvent(template(BENS)), { code: "signer-missing" });
  assert.equal(events.length, before);
});

test("a visitor's history stays on the device", async () => {
  nostrClient.pubkey = "";
  clearActiveSigner();
  const film = { type: "e", value: ONE, watchedAt: Date.parse("2026-05-03") / 1000 };
  await updateWatchHistoryList(nostrClient.watchHistory, [film]).catch(() => null);
  assert.deepEqual(events, []);
});

test("only what was asked for is sent", async () => {
  for (const change of [{ kind: 0 }, { content: "bye" }, { tags: [["p", ONE]] }]) {
    setActiveSigner({
      type: "nip46",
      pubkey: ANNAS,
      signEvent: async (event) => finalizeEvent({ ...event, ...change }, ANNA),
    });
    await assert.rejects(resolveActiveSigner(ANNAS).signEvent(template(ANNAS)), {
      code: "signer-other-event",
    });
  }
});

test("an answer that bears no name isn't used", async () => {
  const signedBy = (event) => finalizeEvent({ ...event }, ANNA);
  const without = (part) => (event) => {
    const { [part]: _, ...rest } = signedBy(event);
    return rest;
  };
  for (const answer of [
    (event) => JSON.stringify(signedBy(event)),
    () => "signed",
    () => undefined,
    (event) => ({ ...signedBy(event), pubkey: "anna" }),
    ...["pubkey", "kind", "content", "tags"].map(without),
  ]) {
    setActiveSigner({ type: "nip46", pubkey: ANNAS, signEvent: async (event) => answer(event) });
    await assert.rejects(resolveActiveSigner(ANNAS).signEvent(template(ANNAS)), {
      code: "signer-other-event",
    });
  }
});

test("work in the background doesn't repeat the sentence, a press brings it back", async () => {
  const signer = await signIn(ANNA);
  now = BEN;
  const tries = async () => {
    for (let i = 0; i < 3; i += 1) {
      await assert.rejects(signer.signEvent(template(ANNAS)), { code: "signer-other-account" });
    }
  };
  await tries();
  assert.deepEqual(told, [ASK_TO_SWITCH_BACK]);
  nextPress();
  await tries();
  assert.deepEqual(told, [ASK_TO_SWITCH_BACK, ASK_TO_SWITCH_BACK]);
});

const settle = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};
/** A remote signer whose owner doesn't answer. */
const silentRemote = async (onQuestion) => {
  const { Nip46RpcClient } = await import("../js/nostr/nip46Client.js");
  return Object.assign(Object.create(Nip46RpcClient.prototype), {
    remotePubkey: BENS, relays: [RELAY], pendingRequests: new Map(),
    requestQueue: { enqueue: (run) => run() },
    ensureSubscription: async () => {},
    ensurePool: async () => pool,
    encryptPayload: async ({ id, method }) => JSON.stringify({ id, method }),
    signEventWithKey: (event) => event,
    publishEventToRelays: async (_pool, _relays, { content }) => {
      onQuestion(JSON.parse(content));
      return [{ success: true }];
    },
    assertAnyRelayAccepted: () => {},
  });
};
test("there is a minute to sign, and one question", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let questions = 0;
  const silent = { ...extension, signEvent: () => ((questions += 1), new Promise(() => {})) };
  window.nostr = silent;
  const byExtension = await createNip07Adapter(silent, { preloadedPubkey: ANNAS });
  const remote = await silentRemote(() => (questions += 1));
  const byRemote = {
    type: "nip46", pubkey: ANNAS, signEvent: (event, options) => remote.signEvent(event, options),
  };
  for (const [signer, options, seconds] of [
    [byExtension, {}, 60],
    [byRemote, {}, 60],
    [byRemote, { timeoutMs: 20_000 }, 20],
  ]) {
    questions = 0;
    let why = null;
    queueSignEvent(signer, template(ANNAS), options).catch((error) => (why = error));
    await settle();
    t.mock.timers.tick(seconds * 1000 - 10);
    await settle();
    assert.equal(why, null, "still time");
    for (let i = 0; i < 40; i += 1) {
      t.mock.timers.tick(5000);
      await settle();
    }
    assert.equal(whyNotPublished(why, "?"), "Your signer didn't answer. Nothing was published. Try again.");
    assert.equal(questions, 1, "asked once");
  }
});

test("a minute to confirm an encryption too: one question a press, and the page says that it waits", async (t) => {
  const { onSignerWait } = await import("../js/nostr/signerWait.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const questions = [];
  const waits = [];
  const stop = onSignerWait((isWaiting) => waits.push(isWaiting));
  const remote = await silentRemote((question) => questions.push(question));
  // As the lists do it: one way of encrypting after the other.
  const save = async (options) => {
    for (const way of ["nip44Encrypt", "nip44Encrypt", "nip04Encrypt"]) {
      try {
        return await remote[way](ANNAS, "text", options);
      } catch {
        // The next way.
      }
    }
    return "nothing";
  };
  const goOn = async (seconds) => {
    for (let i = 0; i < seconds; i += 1) {
      t.mock.timers.tick(1000);
      await settle();
    }
  };

  let saved = null;
  save().then((value) => (saved = value));
  await settle();
  await goOn(2);
  assert.deepEqual(waits, [], "nothing is said for a quick answer");
  await goOn(57);
  assert.deepEqual(waits, [true]);
  assert.equal(saved, null, "still time");
  await goOn(2);
  assert.equal(saved, "nothing");
  assert.deepEqual(waits, [true, false]);
  assert.deepEqual(questions.map(({ method }) => method), ["nip44_encrypt"]);

  nextPress();
  saved = null;
  save().then((value) => (saved = value));
  await settle();
  assert.equal(questions.length, 2, "the next press asks again");
  await goOn(30);
  remote.pendingRequests.get(questions[1].id).resolve("sealed text");
  await settle();
  assert.equal(saved, "sealed text");
  assert.deepEqual(waits, [true, false, true, false]);

  nextPress();
  saved = null;
  remote.nip44Encrypt(ANNAS, "text", { timeoutMs: 20_000 }).catch(() => (saved = "given up"));
  await settle();
  await goOn(21);
  assert.equal(saved, "given up");
  assert.equal(waits.length, 4, "work in the background says nothing");
  stop();
});

test("what was said after the wait stays", { skip: !Application }, () => {
  const statusMessage = { textContent: "" };
  const page = {
    notificationController: { statusMessage },
    showStatus: (text) => (statusMessage.textContent = text),
  };
  const wait = (isWaiting) => Application.prototype.showSignerWait.call(page, isWaiting);
  wait(true);
  assert.equal(statusMessage.textContent, "Waiting for your signer. Confirm it there.");
  wait(false);
  assert.equal(statusMessage.textContent, "");
  wait(true);
  page.showStatus("Saved.");
  wait(false);
  assert.equal(statusMessage.textContent, "Saved.");
});

test("the upload form keeps what was typed when nothing was published", async () => {
  const done = [];
  const form = (answer) => ({
    submitButton: {},
    publishVideoNote: async () => answer,
    showSuccess: () => done.push("said it's done"),
    close: () => done.push("closed"),
    resetForm: () => done.push("emptied"),
  });
  const film = { title: "Film", url: "https://films.example/a.mp4" };
  await UploadModal.prototype.publish.call(form(false), film);
  assert.deepEqual(done, []);
  await UploadModal.prototype.publish.call(form(true), film);
  assert.deepEqual(done, ["said it's done", "closed", "emptied"]);
});

test("subscriptions, topics and relays go the same way", async () => {
  const list = new subscriptions.constructor();
  list.ensureSubscriptionListSubscription = () => {};
  list.refreshActiveFeed = async () => null;
  const topics = new HashtagPreferencesService();
  topics.ensureHashtagPreferencesSubscription = () => null;
  await signIn(ANNA);
  await list.loadSubscriptions(ANNAS);
  await topics.load(ANNAS);

  now = BEN;
  nextPress();
  await assert.rejects(list.addChannel(ONE, ANNAS));
  topics.addInterest("cats");
  await assert.rejects(topics.publish({ pubkey: ANNAS }));
  await assert.rejects(relayManager.publishRelayList(ANNAS), { message: ASK_TO_SWITCH_BACK });
  assert.deepEqual(events, []);
  list.reset();
  topics.reset();
});

test("a list that can't be opened isn't shown as empty, and brings nobody back", async () => {
  hold(hidden(ANNA, ONE));
  await signIn(ANNA);
  await userBlocks.loadBlocks(ANNAS);
  const page = new ProfileBlockListController({
    panes: { blocked: document.getElementById("pane") },
    services: { userBlocks, getProfileCacheEntry: () => ({}) },
    safeEncodeNpub: (hex) => hex,
    dmController: { createCompactProfileSummary: () => document.createElement("span") },
    createViewChannelButton: () => null,
    createCopyNpubButton: () => null,
    createRemoveButton: () => null,
  });
  page.cacheDomReferences();
  page.populateBlockedList();
  const said = () => page.blockListStatus?.textContent || "";
  assert.equal(said(), "");

  hold({ ...hidden(BEN, TWO), pubkey: ANNAS, created_at: 1700000100 });
  await userBlocks.loadBlocks(ANNAS);
  page.populateBlockedList();
  assert.deepEqual(userBlocks.getBlockedPubkeys(), [ONE]);
  assert.match(said(), /can't be opened right now/);

  userBlocks.reset();
  await userBlocks.loadBlocks(ANNAS);
  page.populateBlockedList();
  assert.match(said(), /can't be opened right now/);
  assert.ok(page.blockListEmpty.classList.contains("hidden"));

  hold({ ...hidden(ANNA, ONE), created_at: 1700000200 });
  await userBlocks.loadBlocks(ANNAS);
  // The first answer comes from few relays; the others are read behind it.
  for (let i = 0; i < 50 && userBlocks.isListUnread(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  page.populateBlockedList();
  assert.equal(said(), "");
});

test("a month of the history that can't be opened is left as it is", async () => {
  await signIn(ANNA);
  const manager = nostrClient.watchHistory;
  const day = (text) => Date.parse(text) / 1000;
  const film = (id, watchedAt) => ({ type: "e", value: id, watchedAt });
  await updateWatchHistoryList(manager, [film(ONE, day("2026-05-03")), film(TWO, day("2026-06-03"))]);
  const month = (name) =>
    events.find((e) => e.tags.some((t) => t[0] === "d" && t[1] === name));
  assert.ok(month("2026-05") && month("2026-06"));

  const strange = { ...month("2026-05"), id: "f".repeat(64), content: seal(BEN, { events: [] }) };
  hold({ ...strange, created_at: strange.created_at + 100 });
  const held = month("2026-05");
  const { items } = await fetchWatchHistory(manager, ANNAS, { forceRefresh: true });
  assert.deepEqual(items.map((item) => item.value).sort(), [ONE, TWO], "nothing disappears");

  const result = await updateWatchHistoryList(manager, [film(THREE, day("2026-05-09"))]);
  assert.equal(result.ok, false);
  assert.equal(month("2026-05"), held);
});

test("the person reads why, not just \"try again\"", { skip: !Application }, () => {
  const shown = [];
  const app = { notificationController: { showError: (text) => shown.push(text) } };
  account.otherAccountError("extension");
  Application.prototype.showError.call(app, "Failed to update your list. Please try again.");
  Application.prototype.showError.call(app, "");
  assert.deepEqual(shown, [ASK_TO_SWITCH_BACK, ""]);

  const page = new JSDOM("").window;
  account.forgetRefusalOnPress(page.document);
  page.document.dispatchEvent(new page.Event("pointerdown"));
  Application.prototype.showError.call(app, "Please enter a title.");
  assert.equal(shown[2], "Please enter a title.", "the next press has its own answer");
});
