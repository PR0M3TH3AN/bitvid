// Tells "sent, but no relay has answered yet" apart from a refusal. Upload, edit and
// delete say so to the person. Lists (subscriptions, blocks, topics, relays) don't
// use it: they count as saved only once a relay confirms them.
//
// test_integrity_note:
//   change_type: ["new_tests"]
//   scenarios:
//     - id: SCN-subscription-publish-timeout
//       given: "a RelayPublishError from a publish"
//       when: "its per-relay failures are classified"
//       then: "all-timeout => soft success; any explicit rejection => hard failure"
//   observable_outcomes:
//     - "every-relay-timeout classifies as all-timeouts (soft success)"
//     - "an explicit rejection (e.g. 'blocked'/'auth-required') does NOT"
//     - "no failures / empty does NOT (nothing to soft-succeed)"
//   determinism_controls:
//     - "constructs real RelayPublishError objects; no network/clock"
//   anti_cheat_rationale:
//     prevents: ["hard-coded return value", "over-mocking internal logic"]
//   relaxation:
//     did_relax_any_assertion: false

import test from "node:test";
import { strict as assert } from "node:assert";
import {
  RelayPublishError,
  relayPublishFailuresAreAllTimeouts as noRelayAnswered,
  assertAnyRelayAcceptedOrUnconfirmed,
} from "../js/nostrPublish.js";

// Build a RelayPublishError the same way assertAnyRelayAccepted does — from the
// per-relay result objects (success:false + an Error whose message is the reason).
const errFrom = (results) =>
  new RelayPublishError("Failed to publish subscription list to any relay.", results, {
    context: "subscription list",
  });
const timeout = (url) => ({ url, success: false, error: new Error("publish timeout") });
const rejected = (url, reason) => ({ url, success: false, error: new Error(reason) });

test("every relay timing out is classified as all-timeouts (soft success)", () => {
  const e = errFrom([timeout("wss://a"), timeout("wss://b"), timeout("wss://c")]);
  assert.equal(noRelayAnswered(e), true);
});

test("an explicit relay rejection is NOT all-timeouts (hard failure)", () => {
  const e = errFrom([timeout("wss://a"), rejected("wss://b", "blocked: spam")]);
  assert.equal(noRelayAnswered(e), false);
});

test("only-rejections are NOT all-timeouts", () => {
  const e = errFrom([rejected("wss://a", "auth-required"), rejected("wss://b", "restricted")]);
  assert.equal(noRelayAnswered(e), false);
});

test("no failures / empty does not soft-succeed", () => {
  assert.equal(noRelayAnswered(errFrom([])), false);
  assert.equal(noRelayAnswered(undefined), false);
  assert.equal(noRelayAnswered({}), false);
});

test("case-insensitive: 'Publish Timeout' still counts as a timeout", () => {
  const e = errFrom([rejected("wss://a", "Publish Timeout")]);
  assert.equal(noRelayAnswered(e), true);
});

// assertAnyRelayAcceptedOrUnconfirmed is the shared helper every list-publish
// caller now uses (subscriptions/blocks/relay-list/dm-hints/hashtags).
const okResult = (url) => ({ url, success: true, error: null });

test("shared helper: a confirmed ack returns unconfirmed:false with accepted", () => {
  const summary = assertAnyRelayAcceptedOrUnconfirmed(
    [okResult("wss://a"), timeout("wss://b")],
    { context: "list" },
  );
  assert.equal(summary.unconfirmed, false);
  assert.equal(summary.accepted.length, 1);
});

test("shared helper: all-timeout returns unconfirmed:true and does NOT throw", () => {
  const summary = assertAnyRelayAcceptedOrUnconfirmed(
    [timeout("wss://a"), timeout("wss://b")],
    { context: "list" },
  );
  assert.equal(summary.unconfirmed, true);
  assert.equal(summary.accepted.length, 0);
  assert.equal(summary.failed.length, 2);
});

test("shared helper: an explicit rejection still throws RelayPublishError", () => {
  assert.throws(
    () =>
      assertAnyRelayAcceptedOrUnconfirmed(
        [timeout("wss://a"), rejected("wss://b", "blocked: spam")],
        { context: "list" },
      ),
    RelayPublishError,
  );
});
