// The rule the embedded player shares with the main player.

import assert from "node:assert/strict";
import test from "node:test";
import { isHeldBack } from "../js/app/heldBackVideo.js";

const AUTHOR = "a".repeat(64);
const video = (extra = {}) => ({ id: "1", pubkey: AUTHOR, title: "T", ...extra });
const lists = ({ blocked = false, events = [] } = {}) => ({
  canAccess: () => !blocked,
  getEventBlacklist: () => events,
});

test("an ordinary video plays", () => {
  assert.equal(isHeldBack(video(), { accessControl: lists() }), false);
});

test("blocked creators, blocked videos, deleted and adult videos don't", () => {
  assert.equal(isHeldBack(video(), { accessControl: lists({ blocked: true }) }), true);
  assert.equal(isHeldBack(video(), { accessControl: lists({ events: ["1"] }) }), true);
  assert.equal(isHeldBack(video({ deleted: true }), { accessControl: lists() }), true);
  assert.equal(isHeldBack(video({ isNsfw: true }), { accessControl: lists() }), true);
  assert.equal(isHeldBack(null, { accessControl: lists() }), true);
});

test("adult videos play for their own creator, or where the site allows them", () => {
  const adult = video({ isNsfw: true });
  assert.equal(isHeldBack(adult, { accessControl: lists(), viewerPubkey: AUTHOR.toUpperCase() }), false);
  assert.equal(isHeldBack(adult, { accessControl: lists(), allowAdult: true }), false);
});
