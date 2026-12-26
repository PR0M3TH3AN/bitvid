/**
 * The first list doesn't wait for the slowest relay, and what the admins hide
 * is not seen on the way, not even for a moment.
 */

import type { Page } from "@playwright/test";
import { finalizeEvent, getPublicKey, nip19 } from "nostr-tools";
import { ADMIN_SUPER_NPUB } from "../../config/instance-config.js";
import { test, expect } from "./helpers/bitvidTestFixture";
import { CLIP } from "./helpers/clip";

const NEVER_OPENS = "ws://127.0.0.1:59322";
const FILMS = "https://films.example/";
const LISTED = Uint8Array.from(Buffer.from("d3".repeat(32), "hex"));
const OTHER = Uint8Array.from(Buffer.from("d4".repeat(32), "hex"));
// The made-up account that js/neverShown.js lists for tests.
const NEVER = Uint8Array.from(Buffer.from("c1".repeat(32), "hex"));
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
// The admin's key is nobody's here, so this carries no real signature.
const adminList = {
  id: "a1".repeat(32),
  sig: "0".repeat(128),
  kind: 30000,
  pubkey: nip19.decode(ADMIN_SUPER_NPUB).data,
  created_at: now() - 1000,
  content: "",
  tags: [["d", "bitvid:admin:blacklist"], ["p", getPublicKey(LISTED)]],
};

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
  await page.addInitScript((urls) => {
    localStorage.setItem("hasSeenDisclaimer", "true");
    localStorage.setItem("__bitvidTestMode__", "1");
    localStorage.setItem("__bitvidTestRelays__", JSON.stringify(urls));
    (window as any).__bitvidTestRelays__ = urls;
    // Every title that ever stood on the page, and when the list view came.
    const seen: string[] = ((window as any).__titles = []);
    new MutationObserver(() => {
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
const shown = (page: Page) => page.locator("#videoList").getByText("Sample shown").first();

test("a relay that never opens holds up neither the first visit nor the next one", async ({
  page, clearRelay, seedRawEvent, relayUrl,
}, testInfo) => {
  await clearRelay();
  for (const event of [adminList, film("Sample hidden", LISTED), film("Sample never", NEVER), film("Sample shown", OTHER)]) {
    await seedRawEvent(event);
  }
  let everythingShut = false;
  let firstTry = 0;
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:/, async (socket) => {
    if (everythingShut || socket.url().startsWith(NEVER_OPENS)) {
      firstTry ||= Date.now();
      await new Promise(() => {});
    }
    socket.connectToServer();
  });

  // First visit. The start gives a relay five seconds; the videos are there before.
  const address = await prepare(page, [relayUrl, NEVER_OPENS]);
  await page.goto(address);
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  expect(firstTry).toBeGreaterThan(0);
  expect(Date.now() - firstTry).toBeLessThan(4500);
  expect(await titles(page)).toEqual(["Sample shown"]);
  await page.screenshot({ path: testInfo.outputPath("first-visit-phone.png") });
  await page.waitForTimeout(6000);
  expect(await titles(page)).toEqual(["Sample shown"]);

  // The next visit, and no relay opens at all: what the browser keeps is shown.
  everythingShut = true;
  firstTry = 0;
  await page.goto(address);
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - firstTry).toBeLessThan(4500);
  expect(await titles(page)).toEqual(["Sample shown"]);
  await page.screenshot({ path: testInfo.outputPath("next-visit-no-relay-phone.png") });
});

test("the lists' relay opens late: the videos come after five seconds, and what is blocked goes", async ({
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
    // This one has nothing but the admins' list, and opens after twelve seconds.
    socket.onMessage((message) => {
      const [type, id, ...filters] = JSON.parse(String(message));
      if (type !== "REQ") return;
      if (filters.some(({ kinds }: any) => kinds?.includes(30000))) {
        socket.send(JSON.stringify(["EVENT", id, adminList]));
      }
      socket.send(JSON.stringify(["EOSE", id]));
    });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, firstTry + 12_000 - Date.now())));
  });
  await page.goto(await prepare(page, [relayUrl, NEVER_OPENS]));
  await expect(shown(page)).toBeVisible({ timeout: 60_000 });
  expect(Date.now() - firstTry).toBeGreaterThan(4500);
  expect(Date.now() - firstTry).toBeLessThan(11_000);
  await expect(page.locator("#videoList").getByText("Sample hidden").first()).toBeVisible();
  await expect(page.locator("#videoList").getByText("Sample hidden")).toHaveCount(0, { timeout: 40_000 });
  await expect(shown(page)).toBeVisible();
  expect(await titles(page)).not.toContain("Sample never");
  await page.screenshot({ path: testInfo.outputPath("blocked-later-gone-phone.png") });
});

test("the view stands before any relay is connected", async ({ page, clearRelay }, testInfo) => {
  await clearRelay();
  await page.routeWebSocket(/^ws:/, () => new Promise(() => {}));
  await page.goto(await prepare(page, [NEVER_OPENS]));
  await expect(page.locator("#viewContainer h2").getByText("Trending")).toBeVisible({ timeout: 4500 });
  await expect(page.locator("#videoList")).toContainText(/Loading|Fetching/);
  await page.screenshot({ path: testInfo.outputPath("view-before-relays-phone.png") });
});
