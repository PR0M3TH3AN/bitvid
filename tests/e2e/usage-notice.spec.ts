import { test, expect } from "./helpers/instrumentedTest";
import { finalizeEvent, getPublicKey } from "nostr-tools";
import { SITE_CONFIG, adminList, withMadeUpAdmin } from "./helpers/adminLists";
import { CLIP } from "./helpers/clip";

// The line appears only at bitvid's own addresses. Here the two files that know
// them get this machine's address instead of one of them; which ones count is
// tested in usage-notice.test.mjs. Everything else comes straight from the local
// build. Every other request, relays included, stays inside the test, and the
// counting requests are caught.
const ONE_OF_THEM = "https://beta.bitvid.network";
const KNOW_THE_ADDRESS = ["/js/ui/usageTotals.js", "/vendor/bitpulse-usage.js"];
const COLLECTOR = "https://collect.relay.bitblocks.network/";
const TEST_SK = Uint8Array.from(Buffer.from("7b".repeat(32), "hex"));

const videoEvent = finalizeEvent(
  {
    kind: 30078,
    created_at: Math.floor(Date.now() / 1000) - 60,
    tags: [
      ["d", "usage-notice"],
      ["t", "video"],
      ["title", "A video in the list"],
      ["s", "nostr:usage-notice"],
      ["url", "https://media.example/video.webm"],
    ],
    content: JSON.stringify({
      version: 3,
      title: "A video in the list",
      videoRootId: "usage-notice",
      mode: "live",
      isPrivate: false,
      deleted: false,
      url: "https://media.example/video.webm",
    }),
  },
  TEST_SK,
);
const AUTHOR = getPublicKey(TEST_SK);
// As on the live site: only approved creators are shown.
const approved = adminList("whitelist", [TEST_SK]);
const wantsApproved = (filter: any) =>
  filter?.kinds?.includes(30000) && (!filter["#d"] || filter["#d"].includes("bitvid:admin:whitelist"));

function wantsVideo(filter: any) {
  return (
    filter?.kinds?.includes(30078) &&
    (!filter.authors || filter.authors.includes(AUTHOR)) &&
    (!filter.ids || filter.ids.includes(videoEvent.id)) &&
    (!filter["#t"] || filter["#t"].includes("video")) &&
    !filter["#d"]
  );
}

async function openSite(page: any, baseURL: string) {
  const sent: any[] = [];
  await page.addInitScript(() => localStorage.setItem("hasSeenDisclaimer", "true"));
  await page.routeWebSocket(/.*/, (socket: any) => {
    socket.onMessage((message: any) => {
      const [type, id, ...filters] = JSON.parse(String(message));
      if (type !== "REQ") return;
      if (filters.some(wantsVideo)) socket.send(JSON.stringify(["EVENT", id, videoEvent]));
      if (filters.some(wantsApproved)) socket.send(JSON.stringify(["EVENT", id, approved]));
      socket.send(JSON.stringify(["EOSE", id]));
    });
  });
  await page.route(/^https:\/\//, async (route: any) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.url().startsWith(COLLECTOR)) {
      if (request.method() === "POST") sent.push(request.postDataJSON());
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
    }
    if (url.host === "media.example") {
      return route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*", "content-type": "video/webm" },
        body: CLIP,
      });
    }
    return route.abort();
  });
  const changed = new Set<string>();
  for (const path of [SITE_CONFIG, ...KNOW_THE_ADDRESS]) {
    await page.route(`${baseURL}${path}*`, async (route: any) => {
      const response = await route.fetch();
      const text = await response.text();
      const body = path === SITE_CONFIG ? withMadeUpAdmin(text) : text.replaceAll(ONE_OF_THEM, baseURL);
      if (body !== text) changed.add(path);
      await route.fulfill({ response, body });
    });
  }
  await page.goto("/");
  await expect.poll(() => [...changed].sort(), { timeout: 60_000 }).toEqual([SITE_CONFIG, ...KNOW_THE_ADDRESS].sort());
  return sent;
}

test.use({ serviceWorkers: "block" });

for (const [name, viewport] of [
  ["phone", { width: 375, height: 812 }],
  ["computer", { width: 1280, height: 720 }],
] as const) {
  test(`the line about counting is in sight once and covers nothing (${name})`, async ({
    page,
    baseURL,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const sent = await openSite(page, baseURL!);
    const everyLine = page.locator("[data-usage-notice]");
    // The closed player holds one of its own; this is the one above the list.
    const line = page.locator("[data-usage-notice]:not(#playerModal *)");
    await expect(line).toBeVisible({ timeout: 60_000 });
    await expect(line).toBeInViewport({ ratio: 1 });
    const list = page.locator("#videoList");
    const card = list.locator('[data-testid="video-card"]:visible').first();
    // What stands first under the heading: the row of topics, which comes with the
    // first cards, or before that the list itself. The line must not move it.
    const firstTop = () => page.evaluate(() =>
      Math.round(document.querySelector("#videoListTags:not([hidden]), #videoList")!.getBoundingClientRect().top));
    await expect(list).toBeVisible({ timeout: 60_000 });
    const startTop = await firstTop();
    await expect(card).toBeVisible({ timeout: 60_000 });
    expect(await firstTop()).toBe(startTop);
    expect(sent).toEqual([]);
    await testInfo.attach(`usage-notice-${name}`, {
      body: await page.screenshot({ path: testInfo.outputPath(`usage-notice-${name}.png`) }),
      contentType: "image/png",
    });

    const covered = await line.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return [...document.querySelectorAll("button, a, input, video, [data-testid='video-card']")]
        .filter((other) => !element.contains(other) && !other.contains(element))
        .filter((other) => {
          const b = other.getBoundingClientRect();
          return (
            b.width > 0 && b.height > 0 && getComputedStyle(other).visibility === "visible" &&
            b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top
          );
        })
        .map((other) => other.id || other.outerHTML.slice(0, 80));
    });
    expect(covered).toEqual([]);

    await line.getByRole("button", { name: "OK" }).focus();
    await page.keyboard.press("Enter");
    await expect(line).toBeHidden();
    // Not a card: a card lifts by itself under the pointer.
    expect(await firstTop()).toBe(startTop);
    await expect
      .poll(() => sent, { timeout: 30_000 })
      .toEqual([{ v: 1, app: "bitvid", surface: "feed", metric: "view" }]);

    await page.reload();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(2_000);
    await expect(everyLine).toHaveCount(0);
  });
}
