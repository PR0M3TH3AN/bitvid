/**
 * BitLogin's form stays on the page after a sign-in. When the account is
 * locked, signed out or changed in it, the page follows. The form here is the
 * real element with a stand-in for its answers: no account is signed in anywhere.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";

const ACCOUNT = "a".repeat(64);
const LOCKED = "BitLogin is locked. Unlock it to go on.";

/** Reports as the form does: the event first, its new screen right after. */
async function tell(page: Page, what: "in" | "locked" | "out") {
  await page.evaluate(
    ([what, account]) => {
      const form = document.getElementById("bitloginWidget") as any;
      form.getPublicKey = async () => account;
      form.signEvent = async (event: object) => ({ ...event, pubkey: account });
      form.logout = async () => {};
      form.dispatchEvent(
        new CustomEvent(what === "in" ? "bitlogin-login" : "bitlogin-logout", {
          detail: what === "in" ? { publicKey: account, method: "bitlogin" } : undefined,
        }),
      );
      form.lock = { on: true, locked: what === "locked", device: false };
      form.goto(what === "locked" ? "unlock" : "welcome");
    },
    [what, ACCOUNT],
  );
}

async function signIn(page: Page) {
  await page.waitForFunction(
    () =>
      customElements.get("bitlogin-auth") &&
      typeof (document.getElementById("bitloginWidget") as any)?.goto === "function",
    undefined,
    { timeout: 60_000 },
  );
  await tell(page, "in");
  await expect(page.locator("#profileButton")).toBeVisible({ timeout: 30_000 });
}

for (const [size, width, height] of [
  ["phone", 375, 740],
  ["computer", 1280, 800],
] as const) {
  test(`a lock covers the upload, typed words stay, a sign-out clears them (${size})`, async ({
    page, gotoApp,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    await gotoApp("/");
    await signIn(page);
    await page.locator("#uploadButton").click();
    const title = page.locator("#uploadModal #input-title");
    await title.fill("Half a na");

    await tell(page, "locked");
    const cover = page.locator("#uploadModal .account-cover");
    await expect(cover.getByText(LOCKED)).toBeVisible();
    await expect(title).toBeHidden();
    for (const name of ["Unlock", "Sign out", "Close"]) {
      const box = await cover.getByRole("button", { name }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: testInfo.outputPath(`locked-upload-${size}.png`) });

    await cover.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByText("Unlock BitLogin")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`unlock-form-${size}.png`) });

    await tell(page, "in");
    await expect(title).toBeVisible();
    await expect(title).toHaveValue("Half a na");
    await expect(page.locator("#loginModal")).toBeHidden();

    await tell(page, "out");
    await expect(page.locator("#uploadModal")).toBeHidden();
    await expect(page.locator("#profileButton")).toBeHidden();
    await expect(page.getByText("You signed out in BitLogin.")).toBeVisible();
    expect(await title.inputValue()).toBe("");
    await page.screenshot({ path: testInfo.outputPath(`signed-out-${size}.png`) });
    await page.locator("#accountNotice").getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#loginModal")).toBeVisible();
  });
}

test("a video that is playing goes on through a lock and a sign-out", async ({
  page, seedEvent, clearRelay, gotoApp,
}) => {
  await clearRelay();
  await seedEvent({ title: "Keeps playing", url: "https://films.example/keeps.mp4" });
  await gotoApp("/");
  await signIn(page);
  await page.locator("#playerModal").evaluate((player) => {
    // Stands in for the picture: what counts is that nobody closes or empties it.
    player.classList.remove("hidden");
    const video = player.querySelector("video")! as any;
    video.pauses = 0;
    video.pause = () => (video.pauses += 1);
    video.setAttribute("data-still-here", "");
  });
  await tell(page, "locked");
  await expect(page.locator("#profileAvatarLocked")).toBeAttached();
  await tell(page, "in");
  await tell(page, "out");
  await expect(page.getByText("You signed out in BitLogin.")).toBeVisible();
  await expect(page.locator("#playerModal")).not.toHaveClass(/hidden/);
  expect(await page.locator("video[data-still-here]").evaluate((video: any) => video.pauses)).toBe(0);
});
