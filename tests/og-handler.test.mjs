// The service that gives chat programs a video's picture and title: it follows
// the site's own switch for which creators are shown. Relays are replaced.

import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { SimplePool } from "nostr-tools/pool";
import { DEFAULT_WHITELIST_MODE_ENABLED } from "../config/instance-config.js";

const AUTHOR = "c".repeat(64);
const ID = "d".repeat(64);
const VIDEO = {
  id: ID,
  pubkey: AUTHOR,
  kind: 21,
  created_at: 1,
  tags: [
    ["title", "A new creator's video"],
    ["imeta", "url https://example.com/v.mp4", "m video/mp4", "image https://example.com/p.jpg"],
  ],
  content: "",
};

async function ask({ video = VIDEO, blocked = [] }) {
  // A fresh copy each time: the service keeps the lists for five minutes.
  const { default: handler } = await import(`../api/og.js?${Math.random()}`);
  mock.method(SimplePool.prototype, "get", async (_relays, filter) => {
    if (filter.ids) return video;
    if (filter["#d"][0].endsWith("blacklist")) {
      return blocked && { tags: blocked.map((key) => ["p", key]) };
    }
    return { tags: [["p", "e".repeat(64)]] };
  });
  mock.method(SimplePool.prototype, "close", () => {});
  const headers = {};
  let body = "";
  const res = {
    setHeader: (name, value) => (headers[name] = value),
    status: () => res,
    send: (html) => (body = html),
    redirect() {},
  };
  await handler(
    { headers: { host: "bitvid.test", "user-agent": "Twitterbot/1.0" }, url: `/?v=${ID}` },
    res,
  );
  mock.restoreAll();
  return { reason: headers["X-Bitvid-OG"], body };
}

test("this site shows every creator", () => {
  assert.equal(DEFAULT_WHITELIST_MODE_ENABLED, false);
});

test("a creator nobody has approved gets their own picture and title", async () => {
  const { reason, body } = await ask({});
  assert.equal(reason, "video");
  assert.match(body, /A new creator&#39;s video/);
  assert.match(body, /example\.com\/p\.jpg/);
});

test("blocked, adult and unprovable videos get the general card", async () => {
  const adult = { ...VIDEO, tags: [...VIDEO.tags, ["content-warning"]] };
  for (const [options, expected] of [
    [{ blocked: [AUTHOR] }, "gated:blacklisted"],
    [{ video: adult }, "gated:nsfw"],
    [{ blocked: null }, "gated:blacklist-unavailable"],
  ]) {
    const { reason, body } = await ask(options);
    assert.equal(reason, expected);
    assert.equal(body.includes("new creator"), false);
  }
});
