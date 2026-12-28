/**
 * Blocking a creator from a card's menu and unblocking on the admin page, pressed as the
 * site's admin. The admin is made up and its lists are really signed.
 */

import { finalizeEvent, getPublicKey } from "nostr-tools";
import { CLIP } from "./helpers/clip";
import { SITE_CONFIG, adminList, keyOf, withMadeUpAdmin } from "./helpers/adminLists";
import { test, expect } from "./helpers/bitvidTestFixture";

const [STAYS, BLOCKED] = ["d4", "d3"].map(keyOf);
const film = (title: string, key: Uint8Array) =>
  finalizeEvent({
    kind: 30078,
    created_at: Math.floor(Date.now() / 1000) - 60,
    tags: [["d", title], ["t", "video"], ["title", title]],
    content: JSON.stringify({
      version: 3, title, videoRootId: title, mode: "live",
      isPrivate: false, deleted: false, url: "https://example.com/v.webm",
    }),
  }, key);

test("blocking takes a creator away, unblocking doesn't approve them again", async ({ page, relay, relayUrl, openProfileModal }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  await page.routeWebSocket(/^wss?:\/\/(?!localhost|127\.0\.0\.1)/, (socket) => socket.close());
  // A card whose film can't be reached is hidden, so these can be.
  await page.route("https://example.com/v.webm*", (route) =>
    route.fulfill({ status: 200, contentType: "video/webm", headers: { "access-control-allow-origin": "*" }, body: CLIP }));
  await page.route(`**${SITE_CONFIG}*`, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: withMadeUpAdmin(await answer.text()) });
  });
  await page.addInitScript((url) => {
    localStorage.setItem("hasSeenDisclaimer", "true");
    localStorage.setItem("__bitvidTestMode__", "1");
    localStorage.setItem("__bitvidTestRelays__", JSON.stringify([url]));
    (window as any).__bitvidTestRelays__ = [url];
  }, relayUrl);
  const seeded = [
    adminList("whitelist", [STAYS, BLOCKED]), adminList("blacklist", []),
    film("Film that stays", STAYS), film("Film that goes", BLOCKED),
  ];
  seeded.forEach((event) => relay.seedEvent(event));
  /** The admin's lists that the page sent, in order: which one, and whether this creator is on it. */
  const sent = () =>
    [...relay.getEvents().values()]
      .filter((event: any) => event.kind === 30000 && !seeded.some(({ id }) => id === event.id))
      .map((event: any) => [
        event.tags[0][1].split(":").pop(),
        event.tags.some((tag: string[]) => tag[1] === getPublicKey(BLOCKED)),
      ]);

  await page.goto(`/?__test__=1&__testRelays__=${encodeURIComponent(relayUrl)}`);
  await page.waitForFunction(() => typeof (window as any).__bitvidTest__ === "object");
  const card = (title: string) => page.locator('#videoList [data-component="video-card"]', { hasText: title });
  await expect(card("Film that goes")).toBeVisible({ timeout: 60000 });
  await page.evaluate(() => (window as any).__bitvidTest__.loginWithNsec("a7".repeat(32)));

  await expect(async () => {
    await card("Film that goes").getByRole("button", { name: "More options" }).click();
    await expect(page.getByRole("menuitem", { name: "Blacklist creator", includeHidden: true })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60000 });
  await page.getByRole("menuitem", { name: "Blacklist creator", includeHidden: true }).click();
  await expect(page.getByText("Blocked, and taken off the whitelist.")).toBeVisible({ timeout: 30000 });
  await expect(card("Film that goes")).toHaveCount(0);
  await expect(card("Film that stays")).toBeVisible();
  expect(sent()).toEqual([["blacklist", true], ["whitelist", false]]);

  await openProfileModal(page, "admin");
  await page.locator("#adminSubtabBlacklist").click();
  const row = page.locator("#adminBlacklistList > li");
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "Unblock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Unblocked, but not on the whitelist.")).toBeVisible({ timeout: 30000 });
  await expect(row).toHaveCount(0);
  expect(sent().slice(2)).toEqual([["blacklist", false]]);
  await expect(card("Film that goes")).toHaveCount(0);
});
