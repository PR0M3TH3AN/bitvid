import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { startUsage, COUNTING_ORIGINS } from "../js/ui/usageTotals.js";
import { setCurrentVideo } from "../js/state/appState.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const TOLD = "bitvid:usage-notice:shown";
const TEXT =
  "bitvid counts how often its lists and player are watched. Only daily totals, never your account or which video.";
const GLOBALS = ["window", "document", "location", "customElements", "HTMLElement", "MutationObserver", "localStorage"];

// The page, the real counting script and a clock of its own. Requests are caught.
function visit({ origin = "https://bitvid.network", stored = {}, gpc = false, inView = true } = {}) {
  const { window } = new JSDOM(
    `<!doctype html><body><div id="app"><main id="viewContainer"></main></div>` +
      `<div>${read("components/disclaimer.html")}</div><div id="modalContainer">${read("components/video-modal.html")}</div>` +
      `<article id="docsContent"></article></body>`,
    { url: `${origin}/`, runScripts: "outside-only", pretendToBeVisual: true },
  );
  const saved = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of GLOBALS) {
    Object.defineProperty(globalThis, name, {
      value: name === "window" ? window : window[name],
      configurable: true,
      writable: true,
    });
  }
  const page = {
    window,
    document: window.document,
    sent: [],
    inView,
    now: 0,
    ticks: [],
  };
  const activation = { isActive: true };
  Object.defineProperty(window.navigator, "userActivation", { value: activation });
  if (gpc) Object.defineProperty(window.navigator, "globalPrivacyControl", { value: true });
  window.performance.now = () => page.now;
  window.setInterval = (fn) => {
    page.ticks.push(fn);
    return page.ticks.length;
  };
  window.clearInterval = (id) => {
    if (id) page.ticks[id - 1] = null;
  };
  window.fetch = async (url, options) => {
    page.sent.push(JSON.parse(options.body));
  };
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return page.inView
      ? { top: 10, bottom: 60, left: 0, right: 300, width: 300, height: 50 }
      : { top: -90, bottom: -40, left: 0, right: 300, width: 300, height: 50 };
  };
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value);
  // A view comes as the app brings it, and its cards after it.
  page.open = async (view, hash = "") => {
    if (hash) window.location.hash = hash;
    page.document.getElementById("viewContainer").innerHTML = read(`views/${view}.html`);
    await new Promise((resolve) => setImmediate(resolve));
  };
  page.cards = () => {
    const card = page.document.createElement("article");
    card.dataset.testid = "video-card";
    page.document.getElementById("videoList").append(card);
  };
  window.eval(read("vendor/bitpulse-usage.js"));
  startUsage(window.BitPulseUsage);
  page.wait = (seconds) => {
    for (let i = 0; i < seconds * 2; i += 1) {
      page.now += 500;
      for (const fn of [...page.ticks]) fn?.();
    }
  };
  page.place = (where = "#app") => page.document.querySelector(`${where} [data-usage-notice]`);
  page.line = (where) => {
    const line = page.place(where);
    return line?.classList.contains("invisible") ? null : line;
  };
  page.press = (name, where) =>
    [...page.line(where).querySelectorAll("button")].find((b) => b.textContent === name).click();
  page.told = () => window.localStorage.getItem(TOLD) !== null;
  page.leave = () => {
    window.close();
    for (const name of GLOBALS) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else delete globalThis[name];
    }
  };
  return page;
}

async function during(options, check) {
  const page = visit(options);
  try {
    if (!options.empty) {
      await page.open("trending");
      page.cards();
    }
    await check(page);
  } finally {
    page.leave();
  }
}

test("the line stands above a public list, and nothing goes before it was in view", async () => {
  await during({}, (page) => {
    page.wait(1);
    assert.match(page.line().textContent, new RegExp(TEXT.replace(/\./g, "\\.")));
    assert.equal(page.line().nextElementSibling?.id, "viewContainer");
    page.wait(3);
    assert.equal(page.told(), false);
    assert.deepEqual(page.sent, []);
    page.wait(3);
    assert.equal(page.told(), true);
    page.wait(12);
    assert.deepEqual(page.sent, [{ v: 1, app: "bitvid", surface: "feed", metric: "view" }]);
  });
});

test("a line that is out of view tells nobody anything", async () => {
  await during({ inView: false }, (page) => {
    page.wait(60);
    assert.equal(page.told(), false);
    assert.deepEqual(page.sent, []);
    page.inView = true;
    page.wait(17);
    assert.equal(page.sent.length, 1);
  });
});

test("OK counts as shown at once, and takes the line away", async () => {
  await during({}, (page) => {
    page.wait(1);
    page.press("OK");
    assert.equal(page.told(), true);
    assert.equal(page.line(), null);
    page.wait(12);
    assert.equal(page.sent.length, 1);
    assert.equal(page.line(), null);
  });
});

test("Turn off in those five seconds sends nothing, then or later", async () => {
  await during({}, (page) => {
    page.wait(2);
    page.press("Turn off");
    assert.equal(page.window.localStorage.getItem("bitpulse.usage.v1"), "off");
    assert.equal(page.line(), null);
    page.wait(60);
    assert.deepEqual(page.sent, []);
    assert.equal(page.line(), null);
  });
});

test("whoever was told once never sees it again", async () => {
  await during({ stored: { [TOLD]: "1" } }, (page) => {
    page.wait(12);
    assert.equal(page.line(), null);
    assert.equal(page.sent.length, 1);
  });
});

test("whoever switched off, or whose browser asks not to be counted, sees no line and sends nothing", async () => {
  for (const options of [{ stored: { "bitpulse.usage.v1": "off" } }, { gpc: true }]) {
    await during(options, (page) => {
      page.wait(60);
      assert.equal(page.line(), null);
      assert.deepEqual(page.sent, []);
      assert.equal(page.told(), false);
    });
  }
});

test("the line has its place before the view and its cards come", async () => {
  await during({ empty: true }, async (page) => {
    const place = page.place();
    assert.equal(place.nextElementSibling?.id, "viewContainer");
    assert.equal(page.document.getElementById("viewContainer").childElementCount, 0);
    await page.open("trending");
    page.cards();
    page.wait(3);
    assert.equal(page.place(), place);
  });
});

test("where cards already stand, the line waits for the next view", async () => {
  await during({ stored: { "bitpulse.usage.v1": "off" } }, async (page) => {
    page.window.localStorage.removeItem("bitpulse.usage.v1");
    page.wait(20);
    assert.equal(page.place(), null);
    assert.deepEqual(page.sent, []);
    await page.open("explore", "#view=explore");
    assert.ok(page.line());
  });
});

test("after an answer the place stays empty, and goes with the next view", async () => {
  await during({}, async (page) => {
    page.wait(1);
    page.press("OK");
    page.wait(20);
    const place = page.place();
    assert.deepEqual([page.line(), place.inert, place.getAttribute("aria-hidden")], [null, true, "true"]);
    await page.open("explore", "#view=explore");
    assert.equal(page.place(), null);
  });
});

test("other pages have no line, the For Kids page neither", async () => {
  await during({}, async (page) => {
    await page.open("kids", "#view=kids");
    assert.equal(page.place(), null);
    await page.open("docs", "#view=docs");
    assert.equal(page.place(), null);
    await page.open("trending", "#view=trending");
    assert.ok(page.line());
  });
});

test("nothing is told while the welcome box covers the line", async () => {
  await during({}, (page) => {
    page.document.getElementById("disclaimerModal").classList.remove("hidden");
    page.wait(20);
    assert.equal(page.told(), false);
    page.document.getElementById("disclaimerModal").classList.add("hidden");
    page.wait(6);
    assert.equal(page.told(), true);
  });
});

test("a box that opens over the line stops its five seconds", async () => {
  await during({}, (page) => {
    page.wait(2);
    page.document.getElementById("disclaimerModal").classList.remove("hidden");
    page.wait(20);
    assert.equal(page.told(), false);
    assert.deepEqual(page.sent, []);
  });
});

test("turning counting on beside its text counts as told", async () => {
  await during({ gpc: true }, (page) => {
    const preference = page.document.createElement("bitvid-usage-preference");
    page.document.getElementById("docsContent").append(preference);
    assert.match(preference.textContent, /Only daily totals are saved, by BitPulse, our own counter\. Cloudflare handles the connection, including your IP\./);
    preference.querySelector("input").click();
    assert.equal(page.told(), true);
    page.wait(12);
    assert.equal(page.line(), null);
    assert.deepEqual(page.sent, [{ v: 1, app: "bitvid", surface: "feed", metric: "view", pressed: true }]);
  });
});

test("beta.bitvid.network counts and has a working switch, the Netlify copy doesn't", async () => {
  assert.deepEqual(COUNTING_ORIGINS, [
    "https://bitvid.network",
    "https://beta.bitvid.network",
    "https://bitvid-beta.vercel.app",
    "https://unstable.bitvid.network",
  ]);
  await during({ origin: "https://beta.bitvid.network", stored: { [TOLD]: "1" } }, (page) => {
    const preference = page.document.createElement("bitvid-usage-preference");
    page.document.getElementById("docsContent").append(preference);
    const input = preference.querySelector("input");
    assert.deepEqual([input.disabled, input.checked], [false, true]);
    page.wait(12);
    assert.equal(page.sent.length, 1);
    input.click();
    assert.equal(page.window.localStorage.getItem("bitpulse.usage.v1"), "off");
  });
});

test("somebody who comes by a link sees the line under the playing video", async () => {
  await during({}, (page) => {
    page.window.history.pushState({}, "", "/?v=nevent1test");
    const player = page.document.getElementById("playerModal");
    const media = page.document.getElementById("modalVideo");
    const place = page.place("#playerModal");
    assert.ok(place.previousElementSibling?.classList.contains("video-modal__stage"));
    player.hidden = false;
    player.classList.remove("hidden");
    Object.defineProperties(media, { paused: { value: false }, readyState: { value: 4 } });
    setCurrentVideo({ id: "fixture", mode: "live", isPrivate: false });
    try {
      media.dispatchEvent(new page.window.Event("playing", { bubbles: true }));
      page.wait(1);
      assert.equal(page.line("#playerModal"), place);
      page.wait(5);
      assert.equal(page.told(), true);
      page.wait(12);
      assert.deepEqual(page.sent, [{ v: 1, app: "bitvid", surface: "player", metric: "view" }]);
      page.press("OK", "#playerModal");
      page.wait(3);
      assert.equal(page.place("#playerModal"), place);
      player.classList.add("hidden");
      page.wait(1);
      assert.equal(page.place("#playerModal"), null);
    } finally {
      setCurrentVideo(null);
    }
  });
});
