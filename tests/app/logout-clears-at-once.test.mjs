// Scenario (SCN-logout-clears-at-once):
//   Given somebody is signed in and the relays answer slowly or never,
//   When they sign out,
//   Then what only they may see or press is gone before anything is awaited,
//   And somebody who signs in and out meanwhile gets a cleanup of their own.

import { test } from "node:test";
import assert from "node:assert/strict";

import { createAuthSessionCoordinator } from "../../js/app/authSessionCoordinator.js";

const FIRST = "a".repeat(64);
const SECOND = "b".repeat(64);

function makeApp({ profileLogout }) {
  const noop = () => {};
  const logger = { warn: noop, info: noop, log: noop, error: noop, debug: noop };
  const auth = createAuthSessionCoordinator({
    devLogger: logger,
    userLogger: logger,
    nostrClient: {},
    getHashViewName: () => "",
    getModerationSettings: () => ({}),
  });

  const done = [];
  const app = Object.assign({ _auth: auth }, auth, {
    pubkey: null,
    nwcSettingsService: { onLogout: async () => {} },
    profileController: { handleAuthLogout: profileLogout },
    nostrService: {
      stopDirectMessageSubscription: () => done.push("messages stopped"),
      clearDirectMessages: () => done.push("messages cleared"),
    },
    applyLoggedOutUiState: () => done.push("buttons hidden"),
  });
  for (const name of [
    "dispatchAuthChange",
    "forceRefreshAllProfiles",
    "handleModerationSettingsChange",
    "loadVideos",
    "renderVideoList",
    "resetHashtagPreferencesState",
    "resetPermissionPromptState",
    "resetViewLoggingState",
    "updateAuthLoadingState",
    "updateShareNostrAuthState",
  ]) {
    app[name] = noop;
  }
  // As in js/app.js, where the methods run on the application itself.
  auth._executeAuthLogout = auth._executeAuthLogout.bind(app);
  return { app, done };
}

const CLEARED = ["buttons hidden", "messages stopped", "messages cleared"];

test("signing out hides the buttons and clears messages before anything waits", () => {
  const { app, done } = makeApp({ profileLogout: () => new Promise(() => {}) });

  void app.handleAuthLogout({ previousPubkey: FIRST });

  assert.deepEqual(done, CLEARED);
});

test("one sign-out reported twice is cleaned up once", async () => {
  const { app, done } = makeApp({ profileLogout: async () => true });
  const detail = { previousPubkey: FIRST };

  await Promise.all([app.handleAuthLogout(detail), app.handleAuthLogout(detail)]);

  assert.deepEqual(done, CLEARED);
});

test("a second account's sign-out is not swallowed by the first one's", () => {
  const { app, done } = makeApp({ profileLogout: () => new Promise(() => {}) });

  void app.handleAuthLogout({ previousPubkey: FIRST });
  done.length = 0;
  void app.handleAuthLogout({ previousPubkey: SECOND });

  assert.deepEqual(done, CLEARED);
});

test("the feed can load later, or be left to the next account", async () => {
  for (const [feed, loads] of [["later", 1], ["skip", 0]]) {
    const { app } = makeApp({ profileLogout: async () => true });
    let started = 0;
    app.loadVideos = () => {
      started += 1;
      return new Promise(() => {});
    };
    app.authService = { logout: async () => ({ previousPubkey: FIRST }) };
    app._auth.requestLogout = app._auth.requestLogout.bind(app);
    await app._auth.requestLogout({ feed });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(started, loads, feed);
  }
});
