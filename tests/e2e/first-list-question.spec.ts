/**
 * One relay answers, one can't be reached: before a first subscription is saved
 * bitvid asks whether there was a list before.
 */

import { test, expect } from "./helpers/bitvidTestFixture";
import { finalizeEvent, getPublicKey, nip19 } from "nostr-tools";

const CREATOR = Uint8Array.from(Buffer.from("d3".repeat(32), "hex"));
const UNREACHABLE = "ws://127.0.0.1:59321";

for (const [name, width, height] of [["phone", 375, 740], ["computer", 1280, 800]] as const) {
  test(`the question before a first list, on a ${name}`, async ({
    page, relay, gotoApp, loginAs, setTestRelays, seedRawEvent, clearRelay, testPubkey,
  }, testInfo) => {
    // bitvid adds public relays to the person's own. Here none of them can be
    // reached: with two answers it would know that the account is new.
    await page.routeWebSocket(/^wss:/, (socket) => socket.close());
    await clearRelay();
    await seedRawEvent(
      finalizeEvent(
        {
          kind: 0,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content: JSON.stringify({ name: "Sample creator" }),
        },
        CREATOR,
      ),
    );
    await page.setViewportSize({ width, height });
    await gotoApp("/");
    await setTestRelays(page, [(relay as any).wsUrl, UNREACHABLE]);
    await loginAs(page);
    await page.evaluate((npub) => {
      location.hash = `#view=channel-profile&npub=${npub}`;
    }, nip19.npubEncode(getPublicKey(CREATOR)));

    const button = page.locator("#subscribeToggleBtn");
    await expect(button).toBeVisible({ timeout: 60000 });
    const saved = async () => {
      const events: any[] = await (await fetch(`${(relay as any).httpUrl}/events`)).json();
      return events.filter(({ kind, pubkey }) => kind === 30000 && pubkey === testPubkey);
    };

    await button.click();
    const question = page.getByRole("dialog").filter({ hasText: "Have you subscribed to anybody on bitvid before?" });
    await expect(question).toBeVisible({ timeout: 60000 });
    // The press shows at once, and can't be made twice.
    await expect(button).toHaveText("Subscribing…");
    await expect(button).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath(`first-list-${name}.png`) });
    for (const label of ["Yes, try again", "No, start now"]) {
      const box = await question.getByRole("button", { name: label }).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    expect(await saved()).toEqual([]);

    // Closing it saves nothing, and the button goes back.
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(button).toHaveText("Subscribe");
    await expect(button).toBeEnabled();
    await expect(page.getByText("Couldn't save that. Try again.").first()).toBeVisible();
    expect(await saved()).toEqual([]);

    await button.click();
    await question.getByRole("button", { name: "No, start now" }).click({ timeout: 60000 });
    await expect.poll(async () => (await saved()).length, { timeout: 60000 }).toBe(1);
    await expect(page.locator("#subscribeToggleBtn")).toHaveAttribute("data-state", "subscribed");
  });
}
