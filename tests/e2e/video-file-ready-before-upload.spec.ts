/**
 * A chosen video that says where it was filmed: the line under it, in both
 * windows, and what is handed to the upload. The files are made here and the
 * upload is a stand-in: nothing leaves the page.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";

const PLACE = "+12.3456-098.7654/";
const LEFT_OUT = "Your camera saved the place where this was filmed. bitvid leaves the place out.";
const KEPT = "The place stays in. Anybody who downloads the video can read it.";
const TRACK = "This video may hold the places where it was filmed, moment by moment. bitvid can't take them out yet. Nothing is uploaded so far.";

const ascii = (value: string) => Array.from(value, (c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...parts: number[][]) => {
  const body = parts.flat();
  return [...u32(body.length + 8), ...ascii(type), ...body];
};
const place = box("udta", box("\u00a9xyz", [0, PLACE.length, 0x15, 0xc7], ascii(PLACE)));
const film = (...inside: number[][]) => ({
  name: "IMG_1.mp4",
  mimeType: "video/mp4",
  buffer: Buffer.from([
    ...box("ftyp", ascii("mp42"), u32(0)),
    ...box("moov", ...inside),
    ...box("mdat", ascii("the film")),
  ]),
});
const withPlace = film(place);
const withTrack = film(
  box("trak", box("mdia", box("minf", box("stbl", box("stsd", u32(0), u32(1), box("camm")))))),
);

/** Opens a window with storage that seems ready and an upload that never ends. */
async function openWindow(page: Page, which: "upload" | "edit") {
  await page.evaluate(async (which) => {
    const { getApplication } = await import("/js/applicationContext.js" as string);
    const app = getApplication();
    const modal = which === "upload" ? app.uploadModal : app.editModal;
    const uploads: any[] = ((window as any).uploads = []);
    if (which === "upload") {
      modal.loadFromStorage = async () => {};
      await modal.open();
      modal.storageConfigured = true;
      modal.isStorageUnlocked = true;
    } else {
      await modal.open({
        id: "a".repeat(64),
        pubkey: "b".repeat(64),
        title: "Holidays",
        url: "https://films.example/old.mp4",
      });
      modal.mediaUploader.resolveActiveConnection = async () => ({
        configured: true, unlocked: true, credentials: {},
      });
    }
    modal.mediaUploader.uploadVideo = (file: File, { onProgress, signal }: any) => {
      uploads.push({ file, signal });
      onProgress({ fraction: 0.4, label: "Uploading video..." });
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    };
  }, which);
}

const sent = (page: Page) =>
  page.evaluate(
    (place) =>
      Promise.all(
        (window as any).uploads.map(async ({ file, signal }: any) => ({
          hasPlace: (await file.text()).includes(place),
          size: file.size,
          isStopped: signal.aborted,
        })),
      ),
    PLACE,
  );

for (const [size, width, height] of [
  ["phone", 375, 740],
  ["computer", 1280, 800],
] as const) {
  for (const which of ["upload", "edit"] as const) {
    test(`${which} window, ${size}: the place is left out, and can be kept`, async ({
      page, gotoApp, loginAs,
    }, testInfo) => {
      await page.setViewportSize({ width, height });
      await gotoApp("/");
      await loginAs(page);
      await openWindow(page, which);
      const input = page.locator(which === "upload" ? "#input-file" : "#editVideoFile");
      const note = page.locator(which === "upload" ? "#video-place-note" : "#editVideoPlaceNote");
      const picture = async (name: string) => {
        await note.scrollIntoViewIfNeeded();
        for (const button of await note.getByRole("button").all()) {
          const at = await button.boundingBox();
          expect(at!.height).toBeGreaterThanOrEqual(44);
          expect(at!.x).toBeGreaterThanOrEqual(0);
          expect(at!.x + at!.width).toBeLessThanOrEqual(width);
        }
        await page.screenshot({ path: testInfo.outputPath(`${name}-${which}-${size}.png`) });
      };
      const bytes = withPlace.buffer.length;
      const instead = which === "upload" ? "Choose another video" : "Keep the old video";

      await expect(note).toBeHidden();
      await input.setInputFiles(withPlace);
      await expect(note.getByText(LEFT_OUT)).toBeVisible();
      expect(await sent(page)).toEqual([{ hasPlace: false, size: bytes, isStopped: false }]);
      await picture("place-left-out");

      await note.getByRole("button", { name: "Keep it in" }).click();
      await expect(note.getByText(KEPT)).toBeVisible();
      await expect(note.getByRole("button", { name: "Leave it out" })).toBeFocused();
      await picture("place-kept");
      expect(await sent(page)).toEqual([
        { hasPlace: false, size: bytes, isStopped: true },
        { hasPlace: true, size: bytes, isStopped: false },
      ]);

      await input.setInputFiles(withTrack);
      await expect(note.getByText(TRACK)).toBeVisible();
      await expect(page.getByText(/^Uploading video/).filter({ visible: true })).toHaveCount(0);
      const [anyway, cancel] = await Promise.all(
        ["Upload anyway", instead].map((name) => note.getByRole("button", { name }).boundingBox()),
      );
      expect(cancel!.y).toBeGreaterThanOrEqual(anyway!.y);
      await picture("track");
      expect((await sent(page)).map(({ isStopped }) => isStopped)).toEqual([true, true]);
      const chooser = which === "upload" ? page.waitForEvent("filechooser") : null;
      await note.getByRole("button", { name: instead }).click();
      await chooser; // it opens at once
      await expect(note).toBeHidden();
      expect(await sent(page)).toHaveLength(2);

      await input.setInputFiles(withTrack);
      await note.getByRole("button", { name: "Upload anyway" }).click();
      await expect(note).toBeHidden();
      await expect.poll(async () => (await sent(page)).length).toBe(3);

      await page.locator(which === "upload" ? "#uploadModal" : "#editVideoModal")
        .locator(".modal-close, #closeEditVideoModal").first().click();
      await expect.poll(async () => (await sent(page))[2].isStopped).toBe(true);

      await openWindow(page, which);
      await input.setInputFiles({ ...withPlace, buffer: withPlace.buffer.subarray(0, 40) });
      await expect(note.getByText("bitvid couldn't check this video")).toBeVisible();
      await picture("unchecked");
    });
  }
}

test("a film without its place still plays", async ({ page, gotoApp }) => {
  await gotoApp("/");
  const result = await page.evaluate(async (place) => {
    const type = ["video/mp4;codecs=avc1.42001f", "video/mp4;codecs=vp09.00.10.08", "video/mp4"]
      .find((one) => MediaRecorder.isTypeSupported(one));
    if (!type) {
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d")!;
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: type });
    const parts: Blob[] = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    const ended = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    for (let i = 0; i < 25; i += 1) {
      context.fillStyle = `rgb(${i * 10}, 0, 0)`;
      context.fillRect(0, 0, 64, 64);
      await new Promise((done) => setTimeout(done, 40));
    }
    recorder.stop();
    await ended;

    // Writes the place into the end of the description, as a phone does.
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    const view = new DataView(bytes.buffer);
    let at = 0;
    while (new TextDecoder().decode(bytes.subarray(at + 4, at + 8)) !== "moov") {
      at += view.getUint32(at);
    }
    const end = at + view.getUint32(at);
    view.setUint32(at, end - at + place.length);
    const chosen = new File(
      [bytes.subarray(0, end), Uint8Array.from(place), bytes.subarray(end)],
      "IMG_1.mp4",
      { type: "video/mp4" },
    );

    const { readVideoPlace } = await import("/js/utils/videoPlace.js" as string);
    const found = await readVideoPlace(chosen);
    const plays = async (file: File) => {
      const video = document.createElement("video");
      video.muted = true;
      video.src = URL.createObjectURL(file);
      await video.play();
      await new Promise((done, fail) => {
        video.ontimeupdate = () => video.currentTime > 0.2 && done(null);
        video.onended = done;
        video.onerror = () => fail(video.error);
      });
      return video.videoWidth;
    };
    return {
      hasPlace: found.hasPlace,
      isSameLength: found.withoutPlace.size === chosen.size,
      before: await plays(chosen),
      after: await plays(found.withoutPlace),
    };
  }, place);
  test.skip(!result, "this browser can't record an MP4 to try it with");
  expect(result).toEqual({ hasPlace: true, isSameLength: true, before: 64, after: 64 });
});
