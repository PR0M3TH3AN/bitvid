import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { createHashChangeHandler } from "../../js/hashChangeHandler.js";

const setupDom = (url) => {
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url });
  const { window } = dom;
  const previousWindow = global.window;
  const previousDocument = global.document;
  const previousHTMLElement = global.HTMLElement;

  global.window = window;
  global.document = window.document;
  global.HTMLElement = window.HTMLElement;

  return () => {
    global.window = previousWindow;
    global.document = previousDocument;
    if (previousHTMLElement === undefined) {
      delete global.HTMLElement;
    } else {
      global.HTMLElement = previousHTMLElement;
    }
  };
};

const createLogger = () => ({
  log() {},
  warn() {},
  error() {},
});

test("handleHashChange defaults to for-you when logged in", async () => {
  const restore = setupDom("https://example.com");

  try {
    const loadViewCalls = [];
    let initCalled = false;

    const handleHashChange = createHashChangeHandler({
      getApplication: () => ({ isUserLoggedIn: () => true }),
      getApplicationReady: () => Promise.resolve(),
      loadView: async (viewUrl) => {
        loadViewCalls.push(viewUrl);
      },
      viewInitRegistry: {
        "for-you": async () => {
          initCalled = true;
        },
      },
      devLogger: createLogger(),
      userLogger: createLogger(),
    });

    await handleHashChange();

    assert.deepEqual(loadViewCalls, ["views/for-you.html"]);
    assert.equal(initCalled, true);
  } finally {
    restore();
  }
});

// spec_correction: commit 04621efc (2026-06-24, "Trending defaults") made
// TRENDING the deliberate logged-out landing ("the best not-personalized
// landing", falling back to Recent only when FEATURE_TRENDING_FEED is off —
// see js/hashChangeHandler.js). This test still encoded the pre-change
// default (most-recent-videos) and has been failing since; the flag defaults
// to true, so the correct observable outcome is views/trending.html.
//
// test_integrity_note:
//   change_type: ["spec_correction"]
//   scenarios:
//     - id: SCN-logged-out-default-view
//       given: "no #view= hash and a logged-out user (FEATURE_TRENDING_FEED default-on)"
//       when: "handleHashChange resolves the default view"
//       then: "the Trending view loads and its init runs"
//   observable_outcomes:
//     - "loadView called with views/trending.html and the trending init fires"
//   determinism_controls:
//     - "JSDOM with fixed URL; injected logged-out application stub"
//   anti_cheat_rationale:
//     prevents: ["snapshot rubber-stamping"]
//   relaxation:
//     did_relax_any_assertion: false
//     if_true_explain_spec_basis: "expectation moved to the newer intended default (equally strict)"
test("handleHashChange defaults to trending when logged out", async () => {
  const restore = setupDom("https://example.com");

  try {
    const loadViewCalls = [];
    let initCalled = false;

    const handleHashChange = createHashChangeHandler({
      getApplication: () => ({ isUserLoggedIn: () => false }),
      getApplicationReady: () => Promise.resolve(),
      loadView: async (viewUrl) => {
        loadViewCalls.push(viewUrl);
      },
      viewInitRegistry: {
        trending: async () => {
          initCalled = true;
        },
      },
      devLogger: createLogger(),
      userLogger: createLogger(),
    });

    await handleHashChange();

    assert.deepEqual(loadViewCalls, ["views/trending.html"]);
    assert.equal(initCalled, true);
  } finally {
    restore();
  }
});

test("handleHashChange respects explicit view regardless of login state", async () => {
  const restore = setupDom("https://example.com/#view=subscriptions");

  try {
    const loadViewCalls = [];
    let initCalled = false;

    const handleHashChange = createHashChangeHandler({
      getApplication: () => ({ isUserLoggedIn: () => true }),
      getApplicationReady: () => Promise.resolve(),
      loadView: async (viewUrl) => {
        loadViewCalls.push(viewUrl);
      },
      viewInitRegistry: {
        subscriptions: async () => {
          initCalled = true;
        },
      },
      devLogger: createLogger(),
      userLogger: createLogger(),
    });

    await handleHashChange();

    assert.deepEqual(loadViewCalls, ["views/subscriptions.html"]);
    assert.equal(initCalled, true);
  } finally {
    restore();
  }
});

/** A page that starts: its three marks are passed by hand. */
const startingPage = ({ account = null, url = "https://example.com", loading } = {}) => {
  const restore = setupDom(url);
  const mark = () => {
    let done;
    return { promise: new Promise((resolve) => (done = resolve)), pass: () => done() };
  };
  const [page, lists, whole] = [mark(), mark(), mark()];
  const said = [];
  const app = { loggedIn: false, activeProfilePubkey: account, isUserLoggedIn: () => app.loggedIn };
  const init = (name) => async () => void said.push(`videos of ${name}`);
  const handle = createHashChangeHandler({
    getApplication: () => app,
    getApplicationReady: () => whole.promise,
    getPageReady: () => page.promise,
    getListsReady: () => lists.promise,
    loadView: async (viewUrl) => {
      await loading;
      said.push(viewUrl.slice(6, -5));
    },
    viewInitRegistry: { trending: init("trending"), "for-you": init("for-you"), kids: init("kids"), docs: init("docs") },
    devLogger: createLogger(),
    userLogger: createLogger(),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { app, page, lists, whole, said, handle, settle, restore };
};

test("the view stands at once, its videos come when the lists may begin", async () => {
  const visit = startingPage();
  try {
    const first = visit.handle();
    visit.page.pass();
    await visit.settle();
    assert.deepEqual(visit.said, ["trending"]);
    visit.lists.pass();
    await first;
    assert.deepEqual(visit.said, ["trending", "videos of trending"]);
  } finally {
    visit.restore();
  }
});

test("a saved account gets For You, and Trending if the sign-in fails", async () => {
  for (const [loggedIn, expected] of [
    [true, ["for-you", "videos of for-you"]],
    [false, ["for-you", "trending", "videos of trending"]],
  ]) {
    const visit = startingPage({ account: "a".repeat(64) });
    try {
      const first = visit.handle();
      visit.page.pass();
      await visit.settle();
      assert.deepEqual(visit.said, ["for-you"]);
      visit.app.loggedIn = loggedIn;
      visit.lists.pass();
      await first;
      assert.deepEqual(visit.said, expected);
    } finally {
      visit.restore();
    }
  }
});

test("a page that isn't a list waits for the whole start, as before", async () => {
  const visit = startingPage({ url: "https://example.com/#view=docs" });
  try {
    const first = visit.handle();
    visit.page.pass();
    visit.lists.pass();
    await visit.settle();
    assert.deepEqual(visit.said, []);
    visit.whole.pass();
    await first;
    assert.deepEqual(visit.said, ["docs", "videos of docs"]);
  } finally {
    visit.restore();
  }
});

test("another list chosen while waiting: only that one gets its videos", async () => {
  const visit = startingPage();
  try {
    const first = visit.handle();
    visit.page.pass();
    await visit.settle();
    window.location.hash = "#view=kids";
    const second = visit.handle();
    await visit.settle();
    visit.lists.pass();
    await Promise.all([first, second]);
    assert.deepEqual(visit.said, ["trending", "kids", "videos of kids"]);
  } finally {
    visit.restore();
  }
});

test("the same list pressed again while its page still loads: the videos wait for the page", async () => {
  let loaded;
  const visit = startingPage({ loading: new Promise((resolve) => (loaded = resolve)) });
  try {
    visit.page.pass();
    visit.lists.pass();
    const first = visit.handle();
    await visit.settle();
    const second = visit.handle();
    await visit.settle();
    assert.deepEqual(visit.said, []);
    loaded();
    await Promise.all([first, second]);
    assert.deepEqual(visit.said, ["trending", "videos of trending"]);
  } finally {
    visit.restore();
  }
});
