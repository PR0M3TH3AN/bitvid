/**
 * A picture is drawn anew before it is uploaded. Here a real browser draws, and
 * the bytes handed to the storage are read. The storage is a stand-in: nothing
 * leaves the page.
 */

import type { Page } from "@playwright/test";
import { test, expect } from "./helpers/bitvidTestFixture";

const NOTE = "written beside the picture";

type Made = {
  sent: { name: string; type: string; hasNote: boolean; hasExif: boolean } | null;
  error: string;
  width: number;
  height: number;
  /** Colours at the left, right, top and bottom, and in the middle. */
  at: Record<"left" | "right" | "top" | "bottom" | "middle", number[]>;
};

/** Builds a picture in the page, uploads it as a thumbnail and reads what went out. */
async function upload(
  page: Page,
  options: {
    kind: "jpeg" | "png" | "damaged";
    width?: number;
    height?: number;
    turned?: boolean;
    seeThrough?: boolean;
    as?: "thumbnail" | "banner";
  },
): Promise<Made> {
  return page.evaluate(
    async ([options, NOTE]) => {
      const { width = 400, height = 200, kind, as = "thumbnail" } = options;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      if (!options.seeThrough) {
        context.fillStyle = "rgb(0, 0, 255)";
        context.fillRect(0, 0, width, height);
      }
      context.fillStyle = "rgb(255, 0, 0)";
      context.fillRect(0, 0, width / 2, height);
      const blob = await new Promise<Blob>((done) =>
        canvas.toBlob((made) => done(made!), `image/${kind === "png" ? "png" : "jpeg"}`, 1),
      );
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const ascii = (value: string) => Array.from(value, (c) => c.charCodeAt(0));

      // What a camera puts right after the first two bytes of a JPEG: which way
      // up it is, a block of its own with two made-up entries, and a sentence.
      const u16 = (n: number) => [n >> 8, n & 255];
      const u32 = (n: number) => [0, 0, ...u16(n)];
      const tiff = [
        ...ascii("MM"), ...u16(42), ...u32(8),
        ...u16(3),
        ...u16(0x010e), ...u16(2), ...u32(NOTE.length + 1), ...u32(98),
        ...u16(0x0112), ...u16(3), ...u32(1), ...u16(options.turned ? 6 : 1), 0, 0,
        ...u16(0x8825), ...u16(4), ...u32(1), ...u32(50),
        ...u32(0),
        // 50: the block
        ...u16(2),
        ...u16(1), ...u16(2), ...u32(2), ...ascii("N"), 0, 0, 0,
        ...u16(2), ...u16(5), ...u32(3), ...u32(98 + NOTE.length + 1),
        ...u32(0),
        ...Array(18).fill(0),
        // 98
        ...ascii(NOTE), 0,
        ...u32(1), ...u32(1), ...u32(2), ...u32(1), ...u32(3), ...u32(1),
      ];
      const exif = [...ascii("Exif"), 0, 0, ...tiff];
      const withNotes =
        kind === "jpeg"
          ? [bytes.slice(0, 2), Uint8Array.from([0xff, 0xe1, ...u16(exif.length + 2), ...exif]), bytes.slice(2)]
          : kind === "png"
          ? [bytes, Uint8Array.from(ascii(NOTE))]
          : [bytes.slice(0, 40), Uint8Array.from(ascii(NOTE))];
      const chosen = new File(withNotes, `IMG_1.${kind === "png" ? "png" : "jpeg"}`, {
        type: kind === "png" ? "image/png" : "image/jpeg",
      });
      const includes = (all: Uint8Array, value: string) =>
        new TextDecoder("latin1").decode(all).includes(value);
      if (!includes(new Uint8Array(await chosen.arrayBuffer()), NOTE)) {
        throw new Error("The chosen file should hold the sentence.");
      }

      const kept: File[] = [];
      const storage = {
        prepareUpload: async () => ({
          settings: {},
          bucketEntry: { publicBaseUrl: "https://files.example", bucket: "b" },
        }),
        resolveConnection: async () => ({ bucket: "b", baseDomain: "https://files.example" }),
        uploadFile: async ({ file }: { file: File }) => void kept.push(file),
      };
      let error = "";
      if (as === "banner") {
        const { ProfileEditController } = await import(
          "/js/ui/profileModal/ProfileEditController.js" as string
        );
        const controller = new ProfileEditController({
          normalizeHexPubkey: (value: string) => value,
          getActivePubkey: () => "f".repeat(64),
          services: { r2Service: storage },
          showError: (message: string) => (error = message),
        });
        controller.editBannerFile = { files: [chosen], value: "" };
        controller.editBannerInput = { value: "" };
        await controller.handleUpload("banner");
      } else {
        const { MediaUploader } = await import("/js/ui/components/mediaUploader.js" as string);
        const uploader = new MediaUploader({
          r2Service: storage,
          getCurrentPubkey: () => "f".repeat(64),
          safeEncodeNpub: () => "npub1example",
        });
        await uploader
          .uploadThumbnail(chosen, { credentials: { provider: "cloudflare_r2" } })
          .catch((reason: Error) => (error = reason.message));
      }

      const at = { left: [], right: [], top: [], bottom: [], middle: [] } as any;
      if (!kept.length) {
        return { sent: null, error, width: 0, height: 0, at };
      }
      const all = new Uint8Array(await kept[0].arrayBuffer());
      const image = await createImageBitmap(kept[0]);
      const { width: w, height: h } = image;
      canvas.width = w;
      canvas.height = h;
      context.drawImage(image, 0, 0);
      const colour = (x: number, y: number) =>
        Array.from(context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data);
      at.left = colour(w * 0.1, h / 2);
      at.right = colour(w * 0.9, h / 2);
      at.top = colour(w / 2, h * 0.1);
      at.bottom = colour(w / 2, h * 0.9);
      at.middle = colour(w / 2, h / 2);
      return {
        sent: {
          name: kept[0].name,
          type: kept[0].type,
          hasNote: includes(all, NOTE),
          hasExif: includes(all, "Exif"),
        },
        error,
        width: w,
        height: h,
        at,
      };
    },
    [options, NOTE] as const,
  );
}

const isRed = ([r, g, b, a]: number[]) => r > 200 && g < 60 && b < 60 && a === 255;
const isBlue = ([r, g, b, a]: number[]) => b > 200 && r < 60 && g < 60 && a === 255;

test("a photo is sent as a drawing, at most 1600 long", async ({ page, gotoApp }) => {
  await gotoApp("/");
  const made = await upload(page, { kind: "jpeg", width: 3200, height: 1600 });
  expect(made.error).toBe("");
  expect(made.sent).toEqual({ name: "picture.jpg", type: "image/jpeg", hasNote: false, hasExif: false });
  expect([made.width, made.height]).toEqual([1600, 800]);
  expect(isRed(made.at.left)).toBe(true);
  expect(isBlue(made.at.right)).toBe(true);
});

test("a photo taken on its side is sent the right way up", async ({ page, gotoApp }) => {
  await gotoApp("/");
  const made = await upload(page, { kind: "jpeg", turned: true });
  expect(made.sent).toEqual({ name: "picture.jpg", type: "image/jpeg", hasNote: false, hasExif: false });
  expect([made.width, made.height]).toEqual([200, 400]);
  expect(isRed(made.at.top)).toBe(true);
  expect(isBlue(made.at.bottom)).toBe(true);
});

test("a see-through picture stays see-through", async ({ page, gotoApp }) => {
  await gotoApp("/");
  const made = await upload(page, { kind: "png", seeThrough: true });
  expect(made.sent?.hasNote).toBe(false);
  expect(["image/webp", "image/png"]).toContain(made.sent?.type);
  expect(isRed(made.at.left)).toBe(true);
  expect(made.at.right[3]).toBe(0);
});

test("a banner may be 2000 long", async ({ page, gotoApp }) => {
  await gotoApp("/");
  const made = await upload(page, { kind: "jpeg", width: 3000, height: 600, as: "banner" });
  expect(made.sent).toEqual({ name: "picture.jpg", type: "image/jpeg", hasNote: false, hasExif: false });
  expect([made.width, made.height]).toEqual([2000, 400]);
});

test("what can't be opened isn't sent, and the page says so", async ({ page, gotoApp }) => {
  await gotoApp("/");
  for (const as of ["thumbnail", "banner"] as const) {
    const made = await upload(page, { kind: "damaged", as });
    expect(made.sent).toBeNull();
    expect(made.error).toBe(
      "bitvid couldn't open this picture, so it wasn't uploaded. Try a JPEG or PNG.",
    );
  }
});
