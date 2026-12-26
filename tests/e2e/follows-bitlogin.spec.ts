/**
 * BitLogin's form stays on the page after a sign-in. When the account is
 * locked, signed out or changed in it, the page follows. The form here is the
 * real element with a stand-in for its answers: no account is signed in anywhere.
 */

import type { Page } from "@playwright/test";
import { finalizeEvent } from "nostr-tools";
import { test, expect } from "./helpers/bitvidTestFixture";
import { CLIP } from "./helpers/clip";

const ACCOUNT = "a".repeat(64);
const LOCKED = "BitLogin is locked. Unlock it to go on.";

/** Reports as the form does: the event first, its new screen right after. */
async function tell(page: Page, what: "in" | "locked" | "out", account = ACCOUNT) {
  await page.evaluate(
    ([what, account]) => {
      const form = document.getElementById("bitloginWidget") as any;
      form.getPublicKey = async () => account;
      form.signEvent = (event: object) =>
        (window as any).signForTest?.(event) ?? Promise.resolve({ ...event, pubkey: account });
      form.logout = async () => {};
      form.dispatchEvent(
        new CustomEvent(what === "in" ? "bitlogin-login" : "bitlogin-logout", {
          detail: what === "in" ? { publicKey: account, method: "bitlogin" } : undefined,
        }),
      );
      form.lock = { on: true, locked: what === "locked", device: false };
      form.goto(what === "locked" ? "unlock" : "welcome");
    },
    [what, account],
  );
}

async function signIn(page: Page, account?: string) {
  await page.waitForFunction(
    () =>
      customElements.get("bitlogin-auth") &&
      typeof (document.getElementById("bitloginWidget") as any)?.goto === "function",
    undefined,
    { timeout: 60_000 },
  );
  await tell(page, "in", account);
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

    // A file on its way: only the window's own progress, nothing is sent.
    const setUpload = (status: string) =>
      page.evaluate(async (status) => {
        const { getApplication } = await import("/js/applicationContext.js" as string);
        const upload = getApplication().uploadModal;
        upload.videoUploadState = { ...upload.videoUploadState, status, progress: 0.4 };
        upload.sourceSections.progress.classList.remove("hidden");
        upload.updateVideoProgress(0.4, "Uploading video...");
      }, status);
    await setUpload("uploading");

    await tell(page, "locked");
    const cover = page.locator("#uploadModal .account-cover");
    await expect(cover.getByText(LOCKED)).toBeVisible();
    await expect(title).toBeHidden();
    for (const name of ["Unlock", "Sign out", "Stop the upload"]) {
      const box = await cover.getByRole("button", { name }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: testInfo.outputPath(`locked-upload-${size}.png`) });
    await setUpload("idle");
    await expect(cover.getByRole("button", { name: "Close" })).toBeVisible();

    await cover.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByText("Unlock BitLogin")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`unlock-form-${size}.png`) });
    await page.keyboard.press("Escape");
    await expect(page.locator("#loginModal")).toBeHidden();
    await expect(cover).toBeVisible();

    await tell(page, "in");
    await expect(title).toBeVisible();
    await expect(title).toHaveValue("Half a na");
    await expect(page.locator("#loginModal")).toBeHidden();

    await tell(page, "out");
    await expect(page.locator("#uploadModal")).toBeHidden();
    await expect(page.locator("#profileButton")).toBeHidden();
    await expect(page.getByText("You signed out in BitLogin.")).toBeVisible();
    expect(await title.inputValue()).toBe("");
    // Words somebody can read: dark on light or light on dark, and nothing behind them.
    const notice = page.locator("#accountNotice");
    const colours = await notice.evaluate(async (element) => {
      const moving = element.parentElement!.getAnimations({ subtree: true });
      await Promise.all(moving.map(({ finished }) => finished.catch(() => {})));
      const { backgroundColor, color } = getComputedStyle(element);
      const numbers = (value: string) => value.match(/[\d.]+/g)!.map(Number);
      const light = ([r, g, b]: number[]) => (r * 299 + g * 587 + b * 114) / 1000;
      const [back, text] = [numbers(backgroundColor), numbers(color)];
      return { through: 1 - (back[3] ?? 1), apart: Math.abs(light(back) - light(text)) };
    });
    expect(colours.through).toBe(0);
    expect(colours.apart).toBeGreaterThan(150);
    await page.screenshot({ path: testInfo.outputPath(`signed-out-${size}.png`) });
    await page.locator("#accountNotice").getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#loginModal")).toBeVisible();
  });
}

for (const [size, width, height] of [
  ["phone", 375, 740],
  ["computer", 1280, 800],
] as const) {
  test(`a lock covers the profile and Subscriptions (${size})`, async ({
    page, gotoApp, openProfileModal,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    await gotoApp("/");
    await signIn(page);
    await page.evaluate(() => {
      window.location.hash = "#view=subscriptions";
    });
    await expect(page.locator("#viewContainer [data-account-view]")).toBeVisible();
    await tell(page, "locked");
    await expect(page.locator("#viewContainer > .account-cover").getByText(LOCKED)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`locked-subscriptions-${size}.png`) });

    await openProfileModal(page);
    // The storage help is a window of its own in there, closed and covered as well.
    const cover = page.locator("#profileModal .account-cover:visible");
    await expect(cover).toHaveCount(1);
    await expect(cover.getByText(LOCKED)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`locked-profile-${size}.png`) });
  });
}

/**
 * The upload window with a film on its way. The window, its file field and
 * "Publish" are the page's own; only the storage behind them is a stand-in, and
 * the notes are signed with the test account and go to the relay on this machine.
 */
async function uploadFilm(page: Page, secretKey: string) {
  await page.exposeFunction("signForTest", (event: any) =>
    finalizeEvent(event, Uint8Array.from(Buffer.from(secretKey, "hex"))),
  );
  await page.evaluate(async () => {
    const { getApplication } = await import("/js/applicationContext.js" as string);
    const upload = getApplication().uploadModal;
    const connection = { id: "one", provider: "cloudflare_r2", meta: { bucket: "films" } };
    upload.storageService = {
      isUnlocked: () => true,
      listConnections: async () => [connection],
      getConnection: async () => ({ ...connection, bucket: "films" }),
    };
    upload.mediaUploader.uploadVideo = (_: File, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve) => {
        (window as any).__upload = {
          signal,
          finish: () =>
            resolve({ url: "https://films.example/film.webm", key: "film.webm", hasValidInfoHash: false }),
        };
      });
  });
  await page.locator("#uploadButton").click();
  await page.waitForFunction(async () => {
    const { getApplication } = await import("/js/applicationContext.js" as string);
    return getApplication().uploadModal.activeCredentials;
  });
  await page.locator("#uploadModal #input-title").fill("Through the window");
  await page
    .locator("#uploadModal #input-file")
    .setInputFiles({ name: "film.webm", mimeType: "video/webm", buffer: CLIP });
  await page.waitForFunction(() => (window as any).__upload);
}
const finishUpload = (page: Page) => page.evaluate(() => (window as any).__upload.finish());
const filmsAtRelay = async (relay: any) =>
  (await (await fetch(`${relay.httpUrl}/events`)).json())
    .filter((event: any) => event.content.includes("Through the window") && event.kind === 30078)
    .map((event: any) => JSON.parse(event.content).url);

test.describe("a film in the upload window", () => {
  test.beforeEach(async ({ page, clearRelay, gotoApp, testPubkey, testPrivateKey }) => {
    await clearRelay();
    await gotoApp("/");
    await signIn(page, testPubkey);
    await uploadFilm(page, testPrivateKey);
  });

  test("uploaded and published: its address goes out", async ({ page, relay }) => {
    await finishUpload(page);
    await page.locator("#uploadModal #btn-submit").click();
    await expect(page.locator("#uploadModal")).toBeHidden({ timeout: 60_000 });
    expect(await filmsAtRelay(relay)).toEqual(["https://films.example/film.webm"]);
  });

  test("locked on the way, then unlocked: film and words are there and go out", async ({
    page, relay, testPubkey,
  }) => {
    await tell(page, "locked");
    const cover = page.locator("#uploadModal .account-cover");
    await expect(cover.getByRole("button", { name: "Stop the upload" })).toBeVisible();
    await finishUpload(page);
    await expect(cover.getByRole("button", { name: "Close" })).toBeVisible();
    await tell(page, "in", testPubkey);
    await expect(cover).toHaveCount(0);
    await expect(page.locator("#uploadModal #input-title")).toHaveValue("Through the window");
    await expect(page.locator("#uploadModal #result-video-url")).toHaveValue(
      "https://films.example/film.webm",
    );
    await page.locator("#uploadModal #btn-submit").click();
    await expect(page.locator("#uploadModal")).toBeHidden({ timeout: 60_000 });
    expect(await filmsAtRelay(relay)).toEqual(["https://films.example/film.webm"]);
  });

  test("signed out on the way: the upload stops, and nothing is published", async ({ page, relay }) => {
    await tell(page, "out");
    await expect(page.locator("#uploadModal")).toBeHidden();
    expect(await page.evaluate(() => (window as any).__upload.signal.aborted)).toBe(true);
    await finishUpload(page); // too late
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
    expect(await page.locator("#uploadModal #result-video-url").inputValue()).toBe("");
    expect(await filmsAtRelay(relay)).toEqual([]);
  });
});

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
