import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { publicSurface } from "../js/ui/usageTotals.js";

const html = (name) => readFileSync(new URL("../" + name + ".html", import.meta.url), "utf8");

test("only public feeds containing rendered cards qualify, and dialogs veto them", () => {
  const { document } = new JSDOM(html("views/trending") + html("components/login-modal")).window;
  const location = new URL("https://bitvid.network/");
  assert.equal(publicSurface(document, location), null);
  const card = document.createElement("article");
  card.dataset.testid = "video-card";
  document.getElementById("videoList").append(card);
  assert.equal(publicSurface(document, location), "feed");
  for (const hash of ["#view=kids", "#view=history", "#view=for-you", "#view=search&q=personal"]) {
    location.hash = hash;
    assert.equal(publicSurface(document, location), null);
  }
  location.hash = "#view=trending";
  assert.equal(publicSurface(document, location), "feed");
  document.getElementById("loginModal").classList.remove("hidden");
  assert.equal(publicSurface(document, location), null);
});

test("require live public playback and suspend on private, children, paused or payment contexts", () => {
  const { document } = new JSDOM(html("components/video-modal")).window;
  const location = new URL("https://bitvid.network/?v=nevent1test");
  const player = document.getElementById("playerModal");
  const media = document.getElementById("modalVideo");
  const video = { id: "fixture", mode: "live", isPrivate: false };
  player.hidden = false;
  player.classList.remove("hidden");
  assert.equal(publicSurface(document, location, video), null);
  Object.defineProperties(media, { paused: { value: false }, readyState: { value: 4 } });
  assert.equal(publicSurface(document, location, video), "player");
  for (const override of [{ isPrivate: true }, { isPrivate: undefined }, { isForKids: true }, { isNsfw: true }, { mode: "dev" }]) {
    assert.equal(publicSurface(document, location, { ...video, ...override }), null);
  }
  const pay = document.getElementById("modalZapDialog");
  pay.hidden = false;
  pay.setAttribute("aria-hidden", "false");
  assert.equal(publicSurface(document, location, video), null);
});

function measure(origin, surface, optOut = false) {
  const { window } = new JSDOM("<!doctype html><body></body>", {
    url: origin,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  try {
    const sent = [];
    let now = 0;
    let tick;
    window.performance.now = () => now;
    window.setInterval = (fn) => { tick = fn; };
    window.fetch = async (url, options) => {
      sent.push({
        url,
        credentials: options.credentials,
        referrerPolicy: options.referrerPolicy,
        payload: JSON.parse(options.body),
      });
    };
    if (optOut) window.localStorage.setItem("bitpulse.usage.v1", "off");
    window.eval(readFileSync(new URL("../vendor/bitpulse-usage.js", import.meta.url), "utf8"));
    window.BitPulseUsage.install({ app: "bitvid", surface, eligible: () => true });
    for (now = 1000; now <= 35000; now += 1000) tick?.();
    return sent;
  } finally {
    window.close();
  }
}

test("all three canonical sites send identical public milestones and honor site opt-out", () => {
  for (const origin of ["https://bitvid.network", "https://bitvid-beta.vercel.app", "https://unstable.bitvid.network"]) {
    for (const surface of ["feed", "player"]) {
      assert.deepEqual(measure(origin, surface), ["view", "active30"].map((metric) => ({
        url: "https://collect.relay.bitblocks.network/v1/totals",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        payload: { v: 1, app: "bitvid", surface, metric },
      })));
      assert.deepEqual(measure(origin, surface, true), []);
    }
  }
});

test("unknown previews and lookalikes cannot submit public counter requests", () => {
  for (const origin of ["https://bitvid-preview.vercel.app", "https://unstable.bitvid.network.invalid", "http://bitvid.network"]) {
    assert.deepEqual(measure(origin, "feed"), []);
  }
});

test("background counting never adds page UI, and settings share the existing site preference", () => {
  for (const signal of [null, "globalPrivacyControl", "doNotTrack"]) {
    const { window } = new JSDOM("<!doctype html><body><main></main></body>", {
      url: "https://bitvid.network/",
      runScripts: "outside-only",
      pretendToBeVisual: true,
    });
    try {
      if (signal) Object.defineProperty(window.navigator, signal, { value: signal === "doNotTrack" ? "1" : true });
      const key = "bitpulse.usage.v1";
      window.localStorage.setItem(key, "off");
      window.eval(readFileSync(new URL("../vendor/bitpulse-usage.js", import.meta.url), "utf8"));
      const usage = window.BitPulseUsage;
      const before = window.document.body.innerHTML;
      const counter = usage.install({ app: "bitvid", surface: "feed", eligible: () => true });
      assert.equal(window.document.body.innerHTML, before);
      const bind = () => {
        const input = window.document.createElement("input");
        input.type = "checkbox";
        window.document.querySelector("main").append(input);
        const cleanup = usage.bind(input, { app: "bitvid" });
        return { input, cleanup };
      };
      const docs = bind();
      const safety = bind();
      assert.equal(docs.input.checked, false);
      assert.equal(safety.input.disabled, Boolean(signal));
      docs.input.click();
      assert.equal(counter.enabled(), !signal);
      assert.equal(safety.input.checked, !signal);
      assert.equal(window.localStorage.getItem(key), signal ? "off" : "on");
      docs.cleanup();
      safety.input.click();
      assert.equal(counter.enabled(), false);
      assert.equal(window.localStorage.getItem(key), "off");
      assert.equal(docs.input.checked, !signal);
      safety.cleanup();
      counter.stop();
    } finally {
      window.close();
    }
  }
});
