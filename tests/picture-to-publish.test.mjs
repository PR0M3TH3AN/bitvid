// What is uploaded is the prepared picture, never the chosen file, at every
// place that uploads one. How a picture is drawn needs a browser:
// tests/e2e/pictures-ready-before-upload.spec.ts.

import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { MediaUploader } from "../js/ui/components/mediaUploader.js";
import { ProfileEditController } from "../js/ui/profileModal/ProfileEditController.js";
import { R2Service } from "../js/services/r2Service.js";
import { S3UploadService } from "../js/services/s3UploadService.js";
import { uploadAttachment } from "../js/services/attachmentService.js";
import {
  fitWithin,
  movingPictureOnly,
  pictureErrorText,
  pictureToPublish,
  PICTURE_NOT_READY,
} from "../js/utils/pictureToPublish.js";

const NOTE = "written beside the picture";
const ascii = (value) => Array.from(value, (c) => c.charCodeAt(0));
const has = (bytes, value) => Buffer.from(bytes).includes(value);

const chosen = (type = "image/jpeg", name = "IMG_1.jpeg") =>
  new File([NOTE], name, { type });
const drawn = async () => new Blob(["drawn"], { type: "image/jpeg" });
const prepare = (file, options) =>
  pictureToPublish(file, { ...options, draw: drawn });
const cannot = (file, options) =>
  pictureToPublish(file, { ...options, draw: async () => { throw new Error("no"); } });

// --- moving pictures ---------------------------------------------------------

function gif(frames) {
  const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0];
  const block = (label, head, data) => [
    0x21, label, ...(head ? [head.length, ...ascii(head)] : []), data.length, ...data, 0,
  ];
  return Uint8Array.from([
    ...ascii("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
    ...block(0xff, "NETSCAPE2.0", [1, 0, 0]),
    ...block(0xfe, "", ascii(NOTE)),
    ...block(0xff, "XMP DataXMP", ascii(NOTE)),
    ...Array(frames).fill(frame).flat(),
    0x3b, ...ascii(NOTE),
  ]);
}

function png(chunks) {
  const parts = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (const [type, data] of chunks) {
    parts.push(0, 0, 0, data.length, ...ascii(type), ...data, 1, 2, 3, 4);
  }
  return Uint8Array.from([...parts, ...ascii(NOTE)]);
}

function webp(flags, chunks) {
  const body = [["VP8X", [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ...chunks].flatMap(
    ([type, data]) => [
      ...ascii(type), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : []),
    ],
  );
  return Uint8Array.from([...ascii("RIFF"), body.length + 4, 0, 0, 0, ...ascii("WEBP"), ...body]);
}

test("a moving picture keeps its frames and nothing else", () => {
  const cases = [
    ["image/gif", gif(2), ["NETSCAPE2.0"]],
    ["image/png", png([
      ["IHDR", [1]], ["acTL", [2]], ["eXIf", ascii(NOTE)], ["tEXt", ascii(NOTE)],
      ["fcTL", [3]], ["IDAT", [4]], ["fdAT", [5]], ["IEND", []],
    ]), ["IHDR", "acTL", "fcTL", "IDAT", "fdAT", "IEND"]],
    ["image/webp", webp(0x0e, [
      ["ANIM", [1]], ["ANMF", [2]], ["ANMF", [3]], ["EXIF", ascii(NOTE)], ["XMP ", ascii(NOTE)],
    ]), ["ANIM", "ANMF"]],
  ];
  for (const [type, bytes, kept] of cases) {
    assert.ok(has(bytes, NOTE), type);
    const only = movingPictureOnly(bytes);
    assert.equal(only.type, type);
    assert.equal(has(only.bytes, NOTE), false, type);
    for (const part of kept) {
      assert.ok(has(only.bytes, part), `${type} keeps ${part}`);
    }
    assert.deepEqual(movingPictureOnly(only.bytes).bytes, only.bytes, `${type} is whole`);
  }
  const made = movingPictureOnly(cases[2][1]).bytes;
  assert.equal(made[20], 0x02, "announces only that it moves");
  assert.equal(new DataView(made.buffer).getUint32(4, true), made.length - 8);
  assert.equal(movingPictureOnly(gif(2)).bytes.filter((b) => b === 0x2c).length, 2);
});

test("a still, damaged or other file is drawn instead", () => {
  assert.equal(movingPictureOnly(gif(1)), null);
  assert.equal(movingPictureOnly(gif(2).subarray(0, 120)), null);
  assert.equal(movingPictureOnly(png([["IHDR", [1]], ["IDAT", [4]], ["IEND", []]])), null);
  assert.equal(movingPictureOnly(webp(0x0c, [["VP8 ", [1]], ["EXIF", ascii(NOTE)]])), null);
  assert.equal(movingPictureOnly(new Uint8Array(4)), null);
  assert.equal(movingPictureOnly(Uint8Array.from(ascii("just some words, no picture"))), null);
});

// --- the step itself ---------------------------------------------------------

test("the size fits the longest side and never grows", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(9000, 1, 1600), { width: 1600, height: 1 });
});

test("the drawing doesn't carry the chosen file's name", async () => {
  const file = await prepare(chosen("image/heic", "My trip.v2.HEIC"));
  assert.equal(file.name, "picture.jpg");
  assert.equal(file.type, "image/jpeg");
  assert.equal(await file.text(), "drawn");
});

test("a moving picture has to open too", async () => {
  const file = new File([gif(2)], "wave.gif", { type: "image/gif" });
  const made = await pictureToPublish(file, { open: async () => {}, draw: drawn });
  assert.equal(made.type, "image/gif");
  assert.equal(has(new Uint8Array(await made.arrayBuffer()), NOTE), false);
  await assert.rejects(
    pictureToPublish(file, { open: async () => { throw new Error("no"); } }),
  );
});

test("what can't be made ready gives a sentence, never the chosen file", async () => {
  for (const draw of [
    async () => null,
    async () => new Blob([], { type: "image/jpeg" }),
    async () => new Blob(["x"], { type: "image/bmp" }),
    async () => { throw new Error("SecurityError"); },
  ]) {
    await assert.rejects(pictureToPublish(chosen(), { draw }), (error) => {
      assert.equal(error.code, PICTURE_NOT_READY);
      assert.match(error.message, /wasn't uploaded/);
      assert.equal(pictureErrorText(error, "other"), error.message);
      return true;
    });
  }
  assert.equal(pictureErrorText(new Error("network"), "other"), "other");
});

// --- every place that uploads one --------------------------------------------

function storageThatKeeps(sent) {
  return {
    prepareUpload: async () => ({
      settings: {},
      bucketEntry: { publicBaseUrl: "https://cdn.example", bucket: "b" },
    }),
    resolveConnection: async () => ({ bucket: "b", baseDomain: "https://cdn.example" }),
    uploadFile: async ({ file, key }) => {
      sent.push([await file.text(), key]);
      return { url: `https://cdn.example/${key}`, key };
    },
  };
}

for (const provider of ["cloudflare_r2", "s3", "blossom"]) {
  test(`thumbnail to ${provider}`, async () => {
    const sent = [];
    const storage = storageThatKeeps(sent);
    const upload = (preparePicture) =>
      new MediaUploader({
        r2Service: storage,
        s3Service: storage,
        blossomService: storage,
        getSigner: async () => ({ signEvent: async (event) => event }),
        getCurrentPubkey: () => "f".repeat(64),
        safeEncodeNpub: () => "npub1abc",
        preparePicture,
      }).uploadThumbnail(chosen(), {
        credentials: { provider, servers: ["https://files.example"] },
      });
    await assert.rejects(upload(cannot), { code: PICTURE_NOT_READY });
    assert.deepEqual(sent, []);
    await upload(prepare);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], "drawn");
  });
}

test("thumbnail that goes along with a video", async () => {
  const INFO_HASH = "a".repeat(40);
  const params = {
    npub: "npub1example",
    file: new File(["video"], "clip.mp4", { type: "video/mp4" }),
    thumbnailFile: chosen(),
    metadata: { title: "Clip" },
    infoHash: INFO_HASH,
    settings: {
      endpoint: "https://s3.example", region: "auto", accountId: "acct",
      accessKeyId: "k", secretAccessKey: "s", bucket: "b", forcePathStyle: false,
      publicBaseUrl: "https://cdn.example", baseDomain: "https://cdn.example",
    },
    publishVideoNote: async () => true,
  };
  const make = {
    s3: (options) => new S3UploadService({
      ensureS3SdkLoaded: async () => {},
      makeS3Client: () => ({}),
      userLogger: { warn() {}, error() {} },
      ...options,
    }),
    r2: (options) => {
      const service = new R2Service({ makeR2Client: () => ({}), ...options });
      service.ensureBucketConfigForNpub = async () => ({
        entry: { bucket: "b", publicBaseUrl: "https://cdn.example" },
      });
      return service;
    },
  };
  for (const [name, build] of Object.entries(make)) {
    for (const [preparePicture, expected] of [
      [prepare, ["drawn", "video"]],
      [cannot, ["video"]],
    ]) {
      const sent = [];
      const service = build({
        preparePicture,
        multipartUpload: async ({ file }) => void sent.push(await file.text()),
      });
      const said = [];
      service.on("uploadStatus", (detail) => said.push(detail.message));
      await (name === "s3"
        ? service.uploadVideo(params)
        : service.handleCloudflareUploadSubmit({
            ...params,
            settings: undefined,
            explicitCredentials: params.settings,
          }));
      assert.deepEqual(sent, expected, `${name}: ${said.join(" / ")}`);
      assert.equal(
        said.some((message) => /wasn't uploaded/.test(message)),
        preparePicture === cannot,
        name,
      );
    }
  }
});

test("profile picture and banner", async () => {
  for (const [type, side] of [["picture", 1600], ["banner", 2000]]) {
    for (const isDrawable of [true, false]) {
      const sent = [];
      const shown = [];
      const sides = [];
      const controller = new ProfileEditController(
        {
          normalizeHexPubkey: (value) => value,
          getActivePubkey: () => "f".repeat(64),
          services: { r2Service: storageThatKeeps(sent) },
          showError: (message) => shown.push(message),
        },
        {
          preparePicture: (file, options) => {
            sides.push(options.longestSide);
            return (isDrawable ? prepare : cannot)(file, options);
          },
        },
      );
      const input = { files: [chosen()], value: "C:\\IMG_1.jpeg" };
      const address = { value: "https://old.example/a.jpg" };
      controller.editPictureFile = controller.editBannerFile = input;
      controller.editPictureInput = controller.editBannerInput = address;
      await controller.handleUpload(type);

      assert.deepEqual(sides, [side]);
      assert.equal(input.value, "", "the same file can be chosen again");
      if (isDrawable) {
        assert.equal(sent[0][0], "drawn");
        assert.match(address.value, /\/\d{13}\/picture\.jpg$/);
        assert.deepEqual(shown, []);
      } else {
        assert.deepEqual(sent, []);
        assert.equal(address.value, "https://old.example/a.jpg");
        assert.match(shown[0], /^bitvid couldn't/);
      }
    }
  }
});

test("a file in a message: only an unencrypted picture is drawn", async () => {
  const send = async (file, encrypt) => {
    const sent = [];
    const result = await uploadAttachment({
      r2Service: storageThatKeeps(sent),
      pubkey: "f".repeat(64),
      file,
      encrypt,
      preparePicture: prepare,
      buildKey: (_pubkey, { name }) => name,
      buildUrl: (base, key) => `${base}/${key}`,
    });
    return { text: sent[0][0], ...result };
  };
  const picture = await send(chosen(), false);
  assert.equal(picture.text, "drawn");
  assert.equal(picture.name, "picture.jpg");
  assert.equal(picture.size, 5);
  assert.equal((await send(chosen("text/plain", "a.txt"), false)).text, NOTE);
  assert.equal((await send(chosen(), true)).name, "IMG_1.jpeg");
});
