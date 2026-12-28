/**
 * Every other server is shut: bitvid still opens, plays its part with the one
 * relay it can reach, and says so when it can reach none.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";
import { CLIP } from "./helpers/clip";

const UNREACHABLE = "ws://127.0.0.1:59321";
const FILMS = "https://films.example/";

/**
 * Shuts everything that isn't on this machine and notes which code was asked for
 * elsewhere. Only the film itself is there: bitvid hides a card whose film isn't.
 */
async function shutOtherServers(page: Page) {
  const code: string[] = [];
  await page.routeWebSocket(/^wss:/, (socket) => socket.close());
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => {
    if (route.request().url().startsWith(FILMS)) {
      return route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*", "content-type": "video/webm" },
        body: CLIP,
      });
    }
    if (route.request().resourceType() === "script") code.push(route.request().url());
    return route.abort();
  });
  return code;
}

test("with every other server shut, the videos of the reachable relay are there", async ({
  page, seedEvent, clearRelay, gotoApp,
}) => {
  const code = await shutOtherServers(page);
  await clearRelay();
  await seedEvent({ title: "Still here", url: `${FILMS}still-here.webm` });
  await gotoApp("/");
  await expect(page.locator("#videoList").getByText("Still here").first()).toBeVisible({ timeout: 60_000 });
  expect(code).toEqual([]);
});

test("a relay that connects after five seconds: the waiting picture, then the videos by themselves", async ({
  page, seedEvent, clearRelay, gotoApp,
}, testInfo) => {
  await shutOtherServers(page);
  await clearRelay();
  await seedEvent({ title: "Came late", url: `${FILMS}came-late.webm` });
  await page.routeWebSocket(/^ws:/, async (socket) => {
    await new Promise((resolve) => setTimeout(resolve, 5500));
    socket.connectToServer();
  });
  // Notes every sentence the page shows on the way.
  await page.addInitScript(() => {
    const seen: string[] = ((window as any).__pageSaid = []);
    new MutationObserver(() => {
      const text = document.getElementById("viewContainer")?.textContent || "";
      for (const words of ["Loading", "Fetching", "can't connect", "Be the first to upload one!"]) {
        if (text.includes(words) && !seen.includes(words)) seen.push(words);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 375, height: 740 });
  const opened = gotoApp("/");
  // From the page itself first, then from the list's view: before any relay is there.
  await expect(page.locator("#viewContainer").getByText(/Loading|Fetching/).first()).toBeVisible({ timeout: 5000 });
  await page.screenshot({ path: testInfo.outputPath("late-relay-waiting-phone.png") });
  await opened;
  await expect(page.locator("#videoList").getByText("Came late").first()).toBeVisible({ timeout: 60_000 });
  const said = await page.evaluate(() => (window as any).__pageSaid);
  expect(said[0]).toBe("Loading");
  expect(said).not.toContain("can't connect");
  expect(said).not.toContain("Be the first to upload one!");
});

test("with no relay reachable either, the page opens and says it", async ({ page }, testInfo) => {
  const code = await shutOtherServers(page);
  await page.addInitScript((relay) => {
    localStorage.setItem("hasSeenDisclaimer", "true");
    localStorage.setItem("__bitvidTestMode__", "1");
    localStorage.setItem("__bitvidTestRelays__", JSON.stringify([relay]));
    (window as any).__bitvidTestRelays__ = [relay];
  }, UNREACHABLE);
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(`/?__test__=1&__testRelays__=${encodeURIComponent(UNREACHABLE)}`);
  await expect(
    page.getByText(
      "bitvid can't connect right now, so it has no videos to show. Check your internet connection, then reload the page.",
    ),
  ).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: testInfo.outputPath("no-relay-phone.png") });
  await expect(page.getByText("Be the first to upload one!")).toHaveCount(0);
  expect(code).toEqual([]);
});
