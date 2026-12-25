import { test, expect } from "./helpers/instrumentedTest";
import { finalizeEvent, getPublicKey } from "nostr-tools";

// The line appears only at bitvid's own addresses, so the local build is served
// under one of them here. Every other request, relays included, stays inside
// the test, and the counting requests are caught.
const ORIGIN = "https://beta.bitvid.network";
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
// Two grey seconds: a card is shown only once its video answered.
const CLIP = Buffer.from(
  "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAKxEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEeTbuMU6uEHFO7a1OsggKb7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECfQAAAAAAAFlSua8GuAQAAAAAAADjXgQFzxYhWWL+YIbAfEJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgibCBILqBEpqBAhJUw2f8c3OgY8CAZ8iaRaOHRU5DT0RFUkSHjUxhdmY2MC4xNi4xMDBzc9ZjwItjxYhWWL+YIbAfEGfIoUWjh0VOQ09ERVJEh5RMYXZjNjAuMzEuMTAyIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVA9ueBAKOigQAAgDACAJ0BKiAAEgAARwiFhYiFhIgCAgAHkSjZYP5oAKOVgQDIALEBAAEQEAAYABhYL/QACHAAo5WBAZAAsQEAARAQABgAGFgv9AAIcACjlYECWACxAQABEBAAGAAYWC/0AAhwAKOVgQMgALEBAAEQEAAYABhYL/QACHAAo5WBA+gAsQEAARAQABgAGFgv9AAIcACjlYEEsACxAQABEBAAGAAYWC/0AAhwAKOVgQV4ALEBAAEQEBRgAGFgv9AAIcAAo5WBBkAAsQEAARAQABgAGFgv9AAIcACjlYEHCACxAQABEBAAGAAYWC/0AAhwABxTu2uRu4+zgQC3iveBAfGCAZ/wgQM=",
  "base64",
);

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
    if (url.origin === ORIGIN) {
      const response = await route.fetch({ url: `${baseURL}${url.pathname}${url.search}` });
      return route.fulfill({ response });
    }
    if (url.host === "media.example") {
      return route.fulfill({
        status: 200,
        headers: { "access-control-allow-origin": "*", "content-type": "video/webm" },
        body: CLIP,
      });
    }
    // Libraries the pages load from elsewhere.
    if (["script", "stylesheet", "font"].includes(request.resourceType())) return route.continue();
    return route.abort();
  });
  await page.goto(`${ORIGIN}/`);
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
    const top = (locator: any) => locator.evaluate((el: Element) => Math.round(el.getBoundingClientRect().top));
    const listTop = await top(list);
    await expect(card).toBeVisible({ timeout: 60_000 });
    expect(await top(list)).toBe(listTop);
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
    // The list, not a card: a card lifts by itself under the pointer.
    expect(await top(list)).toBe(listTop);
    await expect
      .poll(() => sent, { timeout: 30_000 })
      .toEqual([{ v: 1, app: "bitvid", surface: "feed", metric: "view" }]);

    await page.reload();
    await expect(card).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(2_000);
    await expect(everyLine).toHaveCount(0);
  });
}
