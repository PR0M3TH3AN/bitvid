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
