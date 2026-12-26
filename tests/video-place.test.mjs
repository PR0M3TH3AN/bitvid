// A video that says where it was filmed is uploaded without it: the same
// length, nothing moved. All files here are made up, box by box.

import "./test-helpers/setup-localstorage.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { readVideoPlace } from "../js/utils/videoPlace.js";
import {
  createVideoPlaceNote,
  PLACE_KEPT,
  PLACE_LEFT_OUT,
  PLACE_MAYBE_TRACK,
  PLACE_REST_UNCHECKED,
  PLACE_STILL_STORED,
  PLACE_TRACK,
  PLACE_UNCHECKED,
} from "../js/ui/components/videoPlaceNote.js";
import { initEditModalUpload } from "../js/ui/components/editModalUpload.js";
import { MediaUploader } from "../js/ui/components/mediaUploader.js";
import { multipartUpload } from "../js/storage/s3-multipart.js";

const PLACE = "+12.3456-098.7654/";
const ascii = (value) => Array.from(value, (c) => c.charCodeAt(0));
const u16 = (n) => [n >> 8, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type, ...parts) => {
  const body = parts.flat();
  return [...u32(body.length + 8), ...(typeof type === "number" ? u32(type) : ascii(type)), ...body];
};
const longBox = (type, ...parts) => {
  const body = parts.flat();
  return [...u32(1), ...ascii(type), ...u32(0), ...u32(body.length + 16), ...body];
};
const film = (parts, name = "IMG_1.mov", type = "video/quicktime") =>
  new File([Uint8Array.from(parts.flat())], name, { type, lastModified: 5 });

const ftyp = box("ftyp", ascii("qt  "), u32(0));
const mdat = box("mdat", ascii("the film itself "));
const mvhd = box("mvhd", ascii("keep me"));
const make = box("\u00a9mak", u16(4), u16(0), ascii("Mine"));
const xyz = (text = PLACE) => box("\u00a9xyz", u16(text.length), [0x15, 0xc7], ascii(text));
const loci = box(
  "loci", u32(0), u16(0x15c7), ascii("Home\0"), [0], u32(0x00629999), u32(0x000c5555), u32(0),
  ascii("earth\0"), ascii("garden\0"),
);
const metadata = (entries, { isLong = false } = {}) =>
  box(
    "meta",
    isLong ? u32(0) : [],
    box("hdlr", u32(0), u32(0), ascii("mdta"), u32(0), u32(0), u32(0)),
    box("keys", u32(0), u32(entries.length), entries.map(([key]) => box("mdta", ascii(key))).flat()),
    box("ilst", entries.map(([, value, kind = 1], i) =>
      box(i + 1, box("data", u32(kind), u32(0), typeof value === "string" ? ascii(value) : value)),
    ).flat()),
  );
const iphone = [
  ["com.apple.quicktime.make", "Apple"],
  ["com.apple.quicktime.location.ISO6709", PLACE],
  ["com.apple.quicktime.location.name", "Garden"],
  ["com.apple.quicktime.location.role", [0, 0, 0, 1], 0],
  ["com.apple.quicktime.creationdate", "2026-12-26"],
];
const xmp = ascii(
  `<x exif:GPSLatitude="12,34N" exif:GPSVersionID="2.2.0.0" dc:title="Mine">` +
    `<photoshop:City>Springfield</photoshop:City><exif:GPSLongitude>98,76W</exif:GPSLongitude></x>`,
);
const xmpId = Array.from(Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex"));
const trackOf = (format, { inside = [], sample = null } = {}) =>
  box("trak", box("mdia", box("minf", box("stbl",
    box("stsd", u32(0), u32(1), box(format, inside)),
    ...(sample ? [box("stsz", u32(0), u32(sample[1]), u32(1)), box("stco", u32(0), u32(1), u32(sample[0]))] : []),
  ))));

const bytesOf = async (file) => Buffer.from(await file.arrayBuffer());

test("the place goes, everything else stays where it was", async () => {
  const cases = {
    "Android, in front": [ftyp, box("moov", mvhd, box("udta", make, xyz())), mdat],
    "behind the film": [ftyp, mdat, box("moov", mvhd, box("udta", make, xyz()))],
    "behind a film with a 64-bit length": [ftyp, longBox("mdat", ascii("the film itself ")), box("moov", mvhd, box("udta", make, xyz()))],
    "a description with a 64-bit length": [ftyp, longBox("moov", mvhd, box("udta", make, xyz())), mdat],
    "3GPP": [ftyp, box("moov", mvhd, box("udta", make, loci)), mdat],
    "in a track": [ftyp, box("moov", mvhd, box("trak", box("udta", make, xyz()))), mdat],
    "a list that ends with zeros": [ftyp, box("moov", mvhd, box("udta", make, xyz(), u32(0))), mdat],
    "iPhone": [ftyp, mdat, box("moov", mvhd, box("udta", make), metadata(iphone))],
    "MP4's longer list": [ftyp, box("moov", mvhd, box("udta", make, metadata(iphone, { isLong: true }))), mdat],
    "several at once": [ftyp, box("moov", mvhd, box("udta", make, xyz(), loci), metadata(iphone)), mdat, box("uuid", xmpId, xmp)],
    "XMP": [ftyp, box("moov", mvhd, box("udta", make)), mdat, box("uuid", xmpId, xmp)],
  };
  for (const [name, parts] of Object.entries(cases)) {
    const chosen = film(parts);
    const before = await bytesOf(chosen);
    const found = await readVideoPlace(chosen);
    assert.deepEqual([found.hasPlace, found.hasTrack, found.isUnchecked], [true, false, false], name);

    const made = found.withoutPlace;
    const after = await bytesOf(made);
    assert.deepEqual([made.name, made.type, made.lastModified], ["IMG_1.mov", "video/quicktime", 5], name);
    assert.equal(after.length, before.length, name);
    for (const said of [PLACE, "Garden", "Home", "garden", "12,34N", "98,76W", "Springfield"]) {
      assert.equal(after.includes(said), false, `${name}: ${said}`);
    }
    for (const kept of ["the film itself ", "keep me", "Mine", "Apple", "2026-12-26", "2.2.0.0"]) {
      assert.equal(after.indexOf(kept), before.indexOf(kept), `${name}: ${kept}`);
    }
    const again = await readVideoPlace(made);
    assert.equal(again.hasPlace, false, `${name}: nothing left to find`);
    assert.equal(again.withoutPlace, made, name);
  }
});

test("only the entry itself is written over", async () => {
  const chosen = film([ftyp, box("moov", mvhd, box("udta", make, xyz())), mdat]);
  const before = await bytesOf(chosen);
  const after = await bytesOf((await readVideoPlace(chosen)).withoutPlace);
  const at = before.indexOf("\u00a9xyz", 0, "latin1");
  const expected = Buffer.from(before);
  expected.write("free", at);
  expected.fill(0, at + 4, at + 4 + 4 + PLACE.length);
  assert.deepEqual(after, expected);
});

test("a film without a place is the chosen file itself", async () => {
  for (const parts of [
    [ftyp, box("moov", mvhd, box("udta", make), metadata(iphone.filter(([key]) => !/location/.test(key)))), mdat],
    [ftyp, mdat, box("moov", mvhd), ascii("a few bytes")],
  ]) {
    const chosen = film(parts);
    const found = await readVideoPlace(chosen);
    assert.equal(found.withoutPlace, chosen);
    assert.deepEqual([found.hasPlace, found.hasTrack, found.isUnchecked], [false, false, false]);
  }
});

test("a track of positions is noticed", async () => {
  const cases = [
    [[ftyp, box("moov", mvhd, trackOf("camm")), mdat], "maybe"],
    [[ftyp, box("moov", mvhd, trackOf("djmd")), mdat], "maybe"],
    [[ftyp, box("moov", mvhd, trackOf("avc1")), mdat], false],
    [[ftyp, box("moov", mvhd, trackOf("mebx", { inside: ascii("com.apple.quicktime.location.ISO6709") })), mdat], true],
    [[ftyp, box("moov", mvhd, trackOf("mebx", { inside: ascii("com.apple.quicktime.video-orientation") })), mdat], false],
    [[ftyp, box("moov", mvhd, box("gps ", u32(0))), mdat], true],
  ];
  for (const [sample, expected] of [["DEVC GPS5 1 2", true], ["DEVC ACCL 1 2", false], ["other maker", "maybe"]]) {
    const data = box("mdat", ascii(sample));
    cases.push([[ftyp, data, box("moov", mvhd, trackOf("gpmd", { sample: [ftyp.length + 8, sample.length] }))], expected]);
  }
  for (const [index, [parts, expected]] of cases.entries()) {
    const { hasTrack, mayHaveTrack } = await readVideoPlace(film(parts));
    assert.equal(hasTrack || (mayHaveTrack && "maybe"), expected, `case ${index}`);
  }
});

test("a Sony camera's track counts only with a latitude in it", async () => {
  const item = (number, value) => [...u16(number), ...u16(value.length), ...value];
  const setName = [0x06, 0x0e, 0x2b, 0x34, 0x02, 0x53, 1, 1, 0x0c, 2, 1, 1, 0x7f, 1, 0, 0];
  const fractions = (...values) => values.flatMap(([above, below]) => [...u32(above), ...u32(below)]);
  const stretch = (...items) => [
    ...u16(0x1c), ...new Array(26).fill(0),
    ...item(0x8000, [1, 2]), ...setName, ...u16(0x8300), ...u16(items.flat().length), ...items.flat(), 0, 0, 0, 0,
  ];
  const status = item(0x8509, ascii("V"));
  const found = item(0x8502, fractions([12, 1], [34, 1], [5600, 100]));
  const none = stretch(status, item(0x8502, fractions([0, 1], [0, 1], [0, 1])));
  const cases = [
    [[stretch(status, found)], true],
    [[none], false],
    [[stretch(status, item(0x8502, fractions([0, 0], [0, 0], [0, 0])))], false],
    [[stretch(status, item(0x8100, fractions([12, 1], [34, 1], [56, 1])))], false],
    [[stretch(status, [...u16(0x8502), ...u16(9000), 1])], false],
    [[ascii("something else altogether")], false],
    [[none, stretch(item(0x8509, ascii("A")), found)], true], // found on the way
  ];
  for (const [index, [stretches, expected]] of cases.entries()) {
    const at = stretches.map((_, i) => ftyp.length + 8 + stretches.slice(0, i).flat().length);
    const track = box("trak", box("mdia", box("minf", box("stbl",
      box("stsd", u32(0), u32(1), box("rtmd")),
      box("stsz", u32(0), u32(Math.max(...stretches.map(({ length }) => length))), u32(at.length)),
      box("stco", u32(0), u32(at.length), at.flatMap(u32)),
    ))));
    const result = await readVideoPlace(film([ftyp, box("mdat", stretches.flat()), box("moov", mvhd, track)]));
    assert.deepEqual(
      [result.hasTrack, result.mayHaveTrack, result.isUnchecked], [false, expected, false], `case ${index}`,
    );
  }
});

test("what can't be followed stays as it is and is said for MP4 and MOV only", async () => {
  const damaged = box("moov", mvhd, box("udta", make, xyz()));
  damaged[mvhd.length + 8 + 3] = 255; // the list claims to be longer than it is
  for (const [parts, name, type, isUnchecked] of [
    [[ftyp, damaged, mdat], "a.mp4", "video/mp4", true],
    [[ftyp, mdat], "a.mov", "", true],
    [[ftyp, box("moov", box("cmov", ascii("packed")))], "a.mov", "", true],
    [[ascii("no box at all, just words")], "a", "video/mp4", true],
    [[[0x1a, 0x45, 0xdf, 0xa3], ascii(PLACE)], "a.mkv", "video/x-matroska", false],
    [[ascii("#EXTM3U and more")], "a.m3u8", "", false],
  ]) {
    const chosen = film(parts, name, type);
    const found = await readVideoPlace(chosen);
    assert.deepEqual([found.hasPlace, found.isUnchecked], [false, isUnchecked], name);
    assert.equal(found.withoutPlace, chosen);
  }
});

test("data behind the last box isn't passed over in silence", async () => {
  const tail = ascii("a camera's own data, positions too");
  const plain = film([ftyp, mdat, box("moov", mvhd), tail]);
  const found = await readVideoPlace(plain);
  assert.deepEqual([found.hasPlace, found.isUnchecked], [false, true]);
  assert.equal(found.withoutPlace, plain);

  const both = await readVideoPlace(film([ftyp, mdat, box("moov", box("udta", xyz())), tail]));
  assert.deepEqual([both.hasPlace, both.isUnchecked], [true, true]);
  assert.equal((await bytesOf(both.withoutPlace)).includes(PLACE), false);
});

test("the film is not read, however long it is", async () => {
  const GB = 1024 ** 3;
  const front = Uint8Array.from([
    ...ftyp, ...u32(1), ...ascii("mdat"), ...u32(2), ...u32(16),
  ]);
  const back = Uint8Array.from(box("moov", mvhd, box("udta", xyz())));
  const backAt = ftyp.length + 8 * GB + 16;
  let read = 0;
  const big = {
    name: "big.mp4",
    type: "video/mp4",
    size: backAt + back.length,
    slice: (start, end = backAt + back.length) => ({
      arrayBuffer: async () => {
        read += end - start;
        const source = start >= backAt ? back.slice(start - backAt, end - backAt) : front.slice(start, end);
        return source.buffer;
      },
    }),
  };
  const RealFile = globalThis.File;
  let pieces;
  globalThis.File = class { constructor(parts) { pieces = parts; } };
  try {
    const found = await readVideoPlace(big);
    assert.equal(found.hasPlace, true);
  } finally {
    globalThis.File = RealFile;
  }
  assert.ok(read < 2000, `${read} bytes read`);
  assert.equal(pieces.length, 3, "two pieces of the original, one new");
});

// --- the line ----------------------------------------------------------------

function makeNote(found, options = {}) {
  const doc = new JSDOM(`<div id="note"></div>`).window.document;
  const host = doc.getElementById("note");
  const note = createVideoPlaceNote(host, {
    ...options,
    readPlace: async (file) => ({
      hasPlace: false, hasTrack: false, isUnchecked: false, withoutPlace: file, ...found,
    }),
  });
  const press = (label) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent === label).click();
  return { host, note, press, said: () => host.querySelector("p")?.textContent ?? "" };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a place: left out by itself, and the person can switch", async () => {
  const { note, press, said, host } = makeNote({ hasPlace: true, withoutPlace: "without" });
  const switched = [];
  assert.equal(await note.choose("chosen", (file) => switched.push(file)), "without");
  assert.equal(said(), PLACE_LEFT_OUT);
  press("Keep it in");
  assert.equal(said(), PLACE_KEPT);
  press("Leave it out");
  assert.equal(said(), PLACE_LEFT_OUT);
  assert.deepEqual(switched, ["chosen", "without"]);
  note.clear();
  assert.equal(host.childNodes.length, 0);
});

test("a track: nothing goes out before the person says so", async () => {
  for (const [label, expected, instead, opened] of [
    ["Upload anyway", "chosen", "", 0],
    ["Choose another video", null, "", 1],
    ["Keep the old video", null, "Keep the old video", 0],
  ]) {
    let choosers = 0;
    const { note, press, said } = makeNote(
      { hasTrack: true, hasPlace: true, withoutPlace: "without" },
      { instead, onAnother: () => (choosers += 1) },
    );
    let result = "waiting";
    void note.choose("chosen").then((value) => (result = value));
    await tick();
    assert.equal(said(), PLACE_TRACK);
    assert.equal(result, "waiting");
    press(label);
    assert.equal(choosers, opened, "at once, or the browser doesn't open it");
    await tick();
    assert.equal(result, expected);
    assert.equal(said(), "");
  }
});

test("a track that can't be told apart is only a maybe", async () => {
  const { note, press, said } = makeNote({ mayHaveTrack: true });
  const result = note.choose("chosen");
  await tick();
  assert.equal(said(), PLACE_MAYBE_TRACK);
  press("Upload anyway");
  assert.equal(await result, "chosen");
});

test("left out after the whole file was uploaded: the first upload is still there", async () => {
  const { note, press, said } = makeNote({ hasPlace: true, withoutPlace: "without" });
  await note.choose("chosen", () => {});
  note.uploaded();
  press("Keep it in");
  assert.equal(said(), PLACE_KEPT);
  press("Leave it out");
  assert.equal(said(), PLACE_LEFT_OUT, "stopped before it was up");
  press("Keep it in");
  note.uploaded();
  press("Leave it out");
  assert.equal(said(), `${PLACE_LEFT_OUT} ${PLACE_STILL_STORED}`);
  await note.choose("another", () => {});
  assert.equal(said(), PLACE_LEFT_OUT);
});

test("a place found, and an end that couldn't be read: both are said", async () => {
  const { note, said } = makeNote({ hasPlace: true, isUnchecked: true, withoutPlace: "without" });
  await note.choose("chosen", () => {});
  assert.equal(said(), `${PLACE_LEFT_OUT} ${PLACE_REST_UNCHECKED}`);
});

test("closing the window or choosing another file ends the question", async () => {
  const { note, said } = makeNote({ hasTrack: true });
  const first = note.choose("first");
  await tick();
  void note.choose("second");
  assert.equal(await first, undefined);
  await tick();
  assert.equal(said(), PLACE_TRACK);
  note.clear();
  assert.equal(said(), "");
});

test("nothing is said without a place; one line when it couldn't be checked", async () => {
  const plain = makeNote({});
  assert.equal(await plain.note.choose("chosen"), "chosen");
  assert.equal(plain.said(), "");
  let choosers = 0;
  const unsure = makeNote({ isUnchecked: true }, { onAnother: () => (choosers += 1) });
  assert.equal(await unsure.note.choose("chosen"), "chosen");
  assert.equal(unsure.said(), PLACE_UNCHECKED);
  unsure.press("Choose another video");
  assert.equal(choosers, 1);
  assert.equal(unsure.said(), "");
});

// --- the way out -------------------------------------------------------------

test("edit window: the file without the place goes out, then the chosen one, and closing stops it", async () => {
  const { window } = new JSDOM(`<div>
    <button id="editVideoFileBtn"></button><input type="file" id="editVideoFile">
    <span id="editVideoUploadStatus"></span><div id="editVideoPlaceNote"></div></div>`);
  const before = globalThis.HTMLElement;
  globalThis.HTMLElement = window.HTMLElement;
  try {
    const uploads = [];
    const modal = {
      fields: {},
      showError: (message) => assert.fail(message),
      mediaUploader: {
        resolveActiveConnection: async () => ({ configured: true, unlocked: true, credentials: {} }),
        uploadVideo: (file, { signal }) => {
          uploads.push({ file, signal });
          return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
        },
      },
    };
    initEditModalUpload(modal, window.document);
    const chosen = film([ftyp, box("moov", mvhd, box("udta", xyz())), mdat]);
    const picker = window.document.getElementById("editVideoFile");
    Object.defineProperty(picker, "files", { value: [chosen] });
    picker.dispatchEvent(new window.Event("change"));
    while (!uploads.length) await tick();
    assert.equal((await bytesOf(uploads[0].file)).includes(PLACE), false);

    window.document.querySelector("#editVideoPlaceNote button").click();
    assert.equal(uploads[0].signal.aborted, true, "the first one stops");
    assert.equal(uploads[1].file, chosen, "byte for byte");

    modal.runningUploads.clear(); // as closing the window does
    modal.stopVideoUpload();
    assert.equal(uploads[1].signal.aborted, true);
    assert.equal(window.document.querySelector("#editVideoPlaceNote").childNodes.length, 0);
    await tick();
  } finally {
    if (before === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = before;
  }
});

test("edit window: choosing another file stops the first at once, a finished one stays", async () => {
  const { window } = new JSDOM(`<div>
    <button id="editVideoFileBtn"></button><input type="file" id="editVideoFile">
    <span id="editVideoUploadStatus"></span><div id="editVideoPlaceNote"></div></div>`);
  const before = globalThis.HTMLElement;
  globalThis.HTMLElement = window.HTMLElement;
  try {
    const uploads = [];
    const modal = {
      fields: {},
      showError: (message) => assert.fail(message),
      mediaUploader: {
        resolveActiveConnection: async () => ({ configured: true, unlocked: true, credentials: {} }),
        uploadVideo: (file, { signal }) =>
          new Promise((finish, reject) => {
            uploads.push({ finish, signal });
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
      },
    };
    initEditModalUpload(modal, window.document);
    const picker = window.document.getElementById("editVideoFile");
    const status = window.document.getElementById("editVideoUploadStatus");
    const note = window.document.getElementById("editVideoPlaceNote");
    const plain = film([ftyp, box("moov", mvhd), mdat]);
    const withTrack = film([ftyp, box("moov", mvhd, trackOf("camm")), mdat]);
    const choose = (file) => {
      Object.defineProperty(picker, "files", { value: [file], configurable: true });
      picker.dispatchEvent(new window.Event("change"));
    };
    const until = async (isSo) => {
      for (let i = 0; !isSo(); i += 1) {
        assert.ok(i < 200, String(isSo));
        await tick();
      }
    };

    choose(plain);
    await until(() => uploads.length === 1);
    assert.match(status.textContent, /Uploading/);
    choose(withTrack);
    await until(() => note.querySelector("button"));
    assert.equal(uploads[0].signal.aborted, true);
    assert.equal(status.textContent, "", "nothing looks as if it were uploading");
    Array.from(note.querySelectorAll("button")).at(-1).click();

    // Couldn't be checked: it goes up as it is, and "Choose another video" stops it.
    let choosers = 0;
    picker.addEventListener("click", () => (choosers += 1));
    choose(film([ftyp, mdat]));
    await until(() => uploads.length === 2);
    assert.equal(note.querySelector("button").textContent, "Choose another video");
    note.querySelector("button").click();
    assert.equal(uploads[1].signal.aborted, true);
    assert.equal(choosers, 1);
    assert.equal(status.textContent, "");
    uploads.pop();

    choose(plain);
    await until(() => uploads.length === 2);
    uploads[1].finish({ url: "https://films.example/new.mp4" });
    await until(() => /uploaded/.test(status.textContent));
    choose(withTrack);
    await until(() => note.querySelector("button"));
    assert.match(status.textContent, /uploaded/);
    assert.equal(uploads.length, 2);
  } finally {
    if (before === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = before;
  }
});

test("fingerprint and upload are of the same file, and a stopped upload goes no further", async () => {
  const stop = new AbortController();
  const seen = [];
  const uploader = new MediaUploader({
    r2Service: {
      prepareUpload: async () => ({ settings: {}, bucketEntry: { publicBaseUrl: "https://a.example", bucket: "b" } }),
      uploadFile: async ({ file, signal }) => {
        seen.push(["upload", file, signal]);
        stop.abort();
      },
    },
    getCurrentPubkey: () => "f".repeat(64),
    safeEncodeNpub: () => "npub1abc",
  });
  uploader.resolveUploadIdentifier = async (file) => (seen.push(["key", file]), "a".repeat(40));
  uploader.generateTorrentMetadata = async ({ file }) => {
    seen.push(["torrent", file]);
    return { hasValidInfoHash: true, infoHash: "a".repeat(40), torrentFile: film([ftyp]) };
  };
  const file = film([ftyp]);
  await assert.rejects(
    uploader.uploadVideo(file, { credentials: { provider: "cloudflare_r2" }, signal: stop.signal }),
    { name: "AbortError" },
  );
  assert.deepEqual(seen.map(([what]) => what), ["key", "upload", "torrent"], "no torrent file goes up");
  assert.ok(seen.every(([, used]) => used === file));
  assert.equal(seen[1][2], stop.signal);
});

test("a stopped upload in parts is given up at the storage too", async () => {
  const stop = new AbortController();
  const sent = [];
  const sdk = Object.fromEntries(
    ["CreateMultipartUpload", "UploadPart", "CompleteMultipartUpload", "AbortMultipartUpload"].map(
      (name) => [`${name}Command`, class { constructor() { this.name = name; } }],
    ),
  );
  const s3 = {
    send: async ({ name }, options) => {
      sent.push(name);
      if (name === "UploadPart") {
        assert.equal(options.abortSignal, stop.signal);
        stop.abort();
      }
      return { UploadId: "1", ETag: "1" };
    },
  };
  const file = new File([new Uint8Array(11 * 1024 * 1024)], "a.mp4");
  await assert.rejects(
    multipartUpload({ s3, sdk, bucket: "b", key: "k", file, signal: stop.signal }),
    { name: "AbortError" },
  );
  assert.deepEqual(sent, ["CreateMultipartUpload", "UploadPart", "AbortMultipartUpload"]);
});
