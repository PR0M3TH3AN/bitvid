/**
 * My Videos on a phone: the list of files without a video, once when every relay
 * has answered and once when one can't be reached, and the question before all go.
 */

import type { Locator } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";
import { nip19 } from "nostr-tools";

const UNREACHABLE = "ws://127.0.0.1:59321";
const WIDTH = 375;
const HEIGHT = 740;
const SURE = "Files in your storage that nothing on bitvid uses. You can delete them to make room.";
const UNSURE =
  "bitvid couldn't check everything, so some of these may still be in use. Try again in a bit.";

async function expectInside(locator: Locator) {
  const box = (await locator.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
}
const textSize = (locator: Locator) =>
  locator.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));

for (const sure of [true, false]) {
  test(`files without a video on a phone, ${sure ? "all relays answer" : "one relay is silent"}`, async ({
    page, relay, seedEvent, clearRelay, gotoApp, setTestRelays, loginAs, openProfileModal, testPubkey,
  }, testInfo) => {
    const picture = (name: string) =>
      page.screenshot({ path: testInfo.outputPath(`my-videos-${name}.png`) });
    const folder = `u/${nip19.npubEncode(testPubkey)}`;
    const film = `${folder}/${"a1".repeat(20)}/holiday-by-the-sea.mp4`;
    const unused = ["b2", "c3"].map((byte) => `${folder}/${byte.repeat(20)}/first-attempt.mp4`);

    // Nothing leaves this machine: no public relay, no storage.
    await page.routeWebSocket(/^wss:/, (socket) => socket.close());
    await page.route("https://files.example/**", (route) => route.abort());
    await clearRelay();
    await seedEvent({ title: "Holiday by the sea", url: `https://files.example/${film}` });
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    await gotoApp("/");
    const relays = [(relay as any).wsUrl, ...(sure ? [] : [UNREACHABLE])];
    await setTestRelays(page, relays);
    await loginAs(page);
    await expect
      .poll(() => page.evaluate(() => (window as any).__bitvidTest__.nostrClient.writeRelays))
      .toEqual(relays);
    await page.evaluate(async (keys) => {
      const { default: storage } = await import("/js/services/r2Service.js" as string);
      (window as any).__deletedFiles = [];
      storage.resolveConnection = async () => ({ publicBaseUrl: "https://files.example" });
      storage.listVideoStorageObjects = async () => ({
        ok: true,
        keys,
        files: keys.map((key: string) => ({ key, putAt: 5 })),
      });
      storage.deleteStorageKeys = async (request: { keys: string[] }) => {
        (window as any).__deletedFiles.push(...request.keys);
        return { ok: true, deleted: request.keys, failed: [] };
      };
    }, [film, ...unused]);

    await openProfileModal(page, "myvideos");
    const section = page.locator("#profileMyVideosOrphans");
    // On a phone the menu comes first, also while signing in is still finishing.
    await page.locator("#profileNavMyVideos").click();
    await expect(section).toBeVisible({ timeout: 60000 });
    await section.scrollIntoViewIfNeeded();
    await picture(sure ? "sure" : "unsure");

    // The film of the video is never on the list.
    await expect(section.locator("li span")).toHaveText(unused.map((key) => key.replace(`${folder}/`, "")));
    const note = section.locator("#profileMyVideosOrphanNote");
    await expect(note).toHaveText(sure ? SURE : UNSURE);
    expect(await textSize(note)).toBeGreaterThanOrEqual(14);
    await expectInside(note);
    for (const button of await section.getByRole("button", { name: "Delete file" }).all()) {
      await expectInside(button);
    }

    const all = section.locator("#profileMyVideosOrphanDeleteAll");
    if (!sure) {
      await expect(all).toBeHidden();
      return;
    }
    await all.click();
    const question = page.getByRole("dialog").filter({ hasText: "Delete all 2 files for good?" });
    const text = question.locator("p");
    await expect(text).toHaveText("Delete all 2 files for good? Nothing on bitvid uses them.");
    await picture("question");
    expect(await textSize(text)).toBeGreaterThanOrEqual(16);
    // A box in the middle, as tall as its text.
    const box = (await question.locator(".modal-sheet").boundingBox())!;
    expect(box.height).toBeLessThan(HEIGHT / 2);
    expect(Math.abs(box.y + box.height / 2 - HEIGHT / 2)).toBeLessThan(HEIGHT / 10);
    expect(box.x).toBeGreaterThan(0);
    for (const name of ["Delete all", "Keep them"]) {
      await expectInside(question.getByRole("button", { name }));
    }
    await question.getByRole("button", { name: "Keep them" }).click();
    await expect(question).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__deletedFiles)).toEqual([]);
  });
}
