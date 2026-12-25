/**
 * Every other server is shut: bitvid still opens, plays its part with the one
 * relay it can reach, and says so when it can reach none.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";

const UNREACHABLE = "ws://127.0.0.1:59321";

/** Shuts everything that isn't on this machine and notes which code was asked for elsewhere. */
async function shutOtherServers(page: Page) {
  const code: string[] = [];
  await page.routeWebSocket(/^wss:/, (socket) => socket.close());
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => {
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
  await seedEvent({ title: "Still here", url: "https://films.example/still-here.mp4" });
  await gotoApp("/");
  await expect(page.locator("#videoList").getByText("Still here").first()).toBeVisible({ timeout: 60_000 });
  expect(code).toEqual([]);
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
      "bitvid can't reach any of its relays right now, so it has no videos to show. Check your internet connection, then reload the page.",
    ),
  ).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: testInfo.outputPath("no-relay-phone.png") });
  await expect(page.getByText("Be the first to upload one!")).toHaveCount(0);
  expect(code).toEqual([]);
});
