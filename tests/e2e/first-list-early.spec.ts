/**
 * The first list doesn't wait for the slowest relay, and only approved creators
 * are seen on the way, nobody else, not even for a moment.
 */

import type { Page } from "@playwright/test";
import { finalizeEvent } from "nostr-tools";
import { SITE_CONFIG, adminList, keyOf, withMadeUpAdmin } from "./helpers/adminLists";
import { test, expect } from "./helpers/bitvidTestFixture";
import { CLIP } from "./helpers/clip";

const NEVER_OPENS = "ws://127.0.0.1:59322";
const FILMS = "https://films.example/";
const LISTED = keyOf("d3");
const OTHER = keyOf("d4");
// The made-up account that js/neverShown.js lists for tests.
const NEVER = keyOf("c1");
const now = () => Math.floor(Date.now() / 1000);

const film = (title: string, key: Uint8Array) =>
  finalizeEvent({
    kind: 30078,
    created_at: now() - 60,
    tags: [["d", title], ["t", "video"], ["title", title]],
    content: JSON.stringify({
      version: 3, title, videoRootId: title, mode: "live",
      isPrivate: false, deleted: false, url: `${FILMS}${title.replace(" ", "-")}.webm`,
    }),
  }, key);
const lists = [adminList("whitelist", [OTHER, NEVER]), adminList("blacklist", [LISTED])];
// Newer and the other way round, but not signed by the admin: they count as not there.
const wrongLists = [adminList("whitelist", [LISTED], 0), adminList("blacklist", [OTHER], 0)]
  .map((event) => ({ ...event, sig: "0".repeat(128) }));

async function prepare(page: Page, relays: string[]) {
  await page.routeWebSocket(/^wss:/, (socket) => socket.close());
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) =>
    route.request().url().startsWith(FILMS)
      ? route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*", "content-type": "video/webm" },
          body: CLIP,
        })
      : route.abort());
  await page.route(`**${SITE_CONFIG}*`, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: withMadeUpAdmin(await answer.text()) });
  });
  await page.addInitScript((urls) => {
    localStorage.setItem("hasSeenDisclaimer", "true");
    localStorage.setItem("__bitvidTestMode__", "1");
    localStorage.setItem("__bitvidTestRelays__", JSON.stringify(urls));
    (window as any).__bitvidTestRelays__ = urls;
    // Every title that ever stood on the page, and when the view and the first card came.
    const seen: string[] = ((window as any).__titles = []);
    const at: Record<string, number> = ((window as any).__at = {});
    new MutationObserver(() => {
      if (document.querySelector("#viewContainer #videoList")) at["view stands"] ||= Date.now();
      if (document.querySelector('#videoList [data-component="video-card"]')) at["first card"] ||= Date.now();
      const text = document.body?.textContent || "";
      for (const title of ["Sample hidden", "Sample never", "Sample shown"]) {
        if (text.includes(title) && !seen.includes(title)) seen.push(title);
      }
    }).observe(document, { childList: true, subtree: true });
  }, relays);
  await page.setViewportSize({ width: 375, height: 740 });
  const query = relays.map((url) => encodeURIComponent(url)).join(",");
  return `/?__test__=1&__testRelays__=${query}`;
}
const titles = (page: Page) => page.evaluate(() => (window as any).__titles);
/** Writes down the moments of a visit, in milliseconds after the first try to reach a relay. */
async function tellMoments(page: Page, visit: string, at: Record<string, number>) {
  Object.assign(at, await page.evaluate(() => (window as any).__at));
  const start = at["first try"];
  const line = Object.entries(at).sort((a, b) => a[1] - b[1]).map(([what, when]) => `${what} ${when - start}`);
  console.log(`[first-list-early] ${visit}: ${line.join(", ")}`);
}
// A question gives a relay that doesn't open 4.4 seconds. Whatever comes sooner after
// the step before it hasn't waited for that relay, also on a slow machine.
const NOT_WAITED = 3500;
const shown = (page: Page) => page.locator("#videoList").getByText("Sample shown").first();

test("a relay that never opens holds up neither the first visit nor the next one", async ({
  page, clearRelay, seedRawEvent, relayUrl,
}, testInfo) => {
  await clearRelay();
  for (const event of [...lists, ...wrongLists, film("Sample hidden", LISTED), film("Sample never", NEVER), film("Sample shown", OTHER)]) {
    await seedRawEvent(event);
  }
  let everythingShut = false;
  let at: Record<string, number> = {};
  const note = (what: string) => (at[what] ||= Date.now());
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, async (socket) => {
    note("first try");
    if (everythingShut || socket.url().startsWith(NEVER_OPENS)) {
      await new Promise(() => {});
    }
    const relay = socket.connectToServer();
    socket.onMessage((message) => {
      const [type, , ...filters] = JSON.parse(String(message));
      if (type === "REQ" && filters.some((f: any) => f.kinds?.includes(30078) && f["#t"]?.includes("video"))) {
        note("videos asked for");
      }
      relay.send(message);
    });
    relay.onMessage((message) => {
      const [type, , event] = JSON.parse(String(message));
      if (type === "EVENT" && event.kind === 30000) note("lists read");
      if (type === "EVENT" && event.kind === 30078) note("videos there");
      socket.send(message);
    });
  });

  // First visit: one relay has everything, and nothing waits for the other one.
  const address = await prepare(page, [relayUrl, NEVER_OPENS]);
  await page.goto(address);
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  await tellMoments(page, "first visit", at);
  expect(at["videos asked for"]).toBeGreaterThanOrEqual(at["lists read"]);
  expect(at["videos asked for"] - at["lists read"]).toBeLessThan(NOT_WAITED);
  expect(at["first card"] - at["videos there"]).toBeLessThan(NOT_WAITED);
  expect(await titles(page)).toEqual(["Sample shown"]);
  await page.screenshot({ path: testInfo.outputPath("first-visit-phone.png") });
  await page.waitForTimeout(6000);
  expect(await titles(page)).toEqual(["Sample shown"]);

  // The next visit, and no relay opens at all: what the browser keeps is shown.
  everythingShut = true;
  at = {};
  await page.goto(address);
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  await tellMoments(page, "next visit, no relay", at);
  expect(at["lists read"]).toBeUndefined();
  expect(at["first card"] - Math.max(at["view stands"], at["first try"])).toBeLessThan(NOT_WAITED);
  expect(await titles(page)).toEqual(["Sample shown"]);
  await page.screenshot({ path: testInfo.outputPath("next-visit-no-relay-phone.png") });
});

test("the lists' relay opens late: nobody is shown before, and the approved creators then", async ({
  page, clearRelay, seedRawEvent, relayUrl,
}, testInfo) => {
  await clearRelay();
  for (const event of [film("Sample hidden", LISTED), film("Sample never", NEVER), film("Sample shown", OTHER)]) {
    await seedRawEvent(event);
  }
  let firstTry = 0;
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, async (socket) => {
    firstTry ||= Date.now();
    if (!socket.url().startsWith(NEVER_OPENS)) {
      socket.connectToServer();
      return;
    }
    // This one has nothing but the admins' lists, and opens after twelve seconds.
    socket.onMessage((message) => {
      const [type, id, ...filters] = JSON.parse(String(message));
      if (type !== "REQ") return;
      if (filters.some(({ kinds }: any) => kinds?.includes(30000))) {
        for (const list of lists) {
          const name = list.tags[0][1];
          if (filters.some((filter: any) => !filter["#d"] || filter["#d"].includes(name))) {
            socket.send(JSON.stringify(["EVENT", id, list]));
          }
        }
      }
      socket.send(JSON.stringify(["EOSE", id]));
    });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, firstTry + 12_000 - Date.now())));
  });
  await page.goto(await prepare(page, [relayUrl, NEVER_OPENS]));
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - firstTry).toBeGreaterThan(11_500);
  await page.waitForTimeout(3000);
  expect(await titles(page)).toEqual(["Sample shown"]);
  await page.screenshot({ path: testInfo.outputPath("lists-came-late-phone.png") });
});

test("the view stands before any relay is connected", async ({ page, clearRelay }, testInfo) => {
  await clearRelay();
  await page.routeWebSocket(/^ws:/, () => new Promise(() => {}));
  await page.goto(await prepare(page, [NEVER_OPENS]));
  await expect(page.locator("#viewContainer h2").getByText("Trending")).toBeVisible({ timeout: 4500 });
  await expect(page.locator("#videoList")).toContainText(/Loading|Fetching/);
  await page.screenshot({ path: testInfo.outputPath("view-before-relays-phone.png") });
});
