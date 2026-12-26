// js/utils/videoPlace.js
//
// Finds out whether a video file says where it was filmed, and makes the same
// file without it. For MP4, MOV and their relatives (boxes, each beginning with
// its length and name). Only the headers and the description (`moov`) are read,
// never the film, so a file of many GB takes no longer than a small one.
//
// The new file is as long as the old one and nothing in it moves: an entry of
// the user data becomes an empty `free` box, a value in a metadata list becomes
// blanks. Layouts: Apple's QuickTime File Format (user data, metadata keys),
// 3GPP TS 26.244 8.2 (`loci`).

const MOST_READ = 128 * 1024 * 1024;
const MOST_SAMPLE = 1024 * 1024;
const FIRST_BOXES = new Set("ftyp styp moov mdat wide free skip pnot".split(" "));
const FILE_NAME = /\.(mp4|mov|m4v|3gp|3g2|qt)$/i;
const FILE_TYPE = /^video\/(mp4|quicktime|x-m4v|3gpp2?)\b/i;

const CONTAINERS = new Set("moov trak mdia minf".split(" "));
const PLACE_ENTRIES = new Set(["\u00a9xyz", "loci"]);
const PLACE_KEY = /(^|\.)location(\.|$)(?!role$)/i;
const XMP_ID = "be7acfcb97a942e89c71999491e3afac";
const XMP_PLACE =
  "(?:exif:GPS(?!VersionID)\\w+|photoshop:(?:City|State|Country)|" +
  "Iptc4xmpCore:(?:Location|CountryCode)|xmpDM:shotLocation)";

// Positions second by second, written by cameras, drones and dashcams.
const TRACK_BOXES = new Set(["GPS ", "gps ", "gps0", "gdat"]);
// Tracks that may hold positions beside other things; which, can't be told here.
const MIXED_FORMATS = new Set(["camm", "djmd"]);
const MOST_LEFT_OVER = 16;

class CannotFollow extends Error {}

const latin1 = (bytes) => new TextDecoder("latin1").decode(bytes);
const nameAt = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4));
const viewOf = (bytes) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function read(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/** The boxes in a stretch of bytes: { type, at, start, end }, start after the header. */
function boxesIn(bytes, from, to) {
  const view = viewOf(bytes);
  const boxes = [];
  for (let at = from; at + 8 <= to; ) {
    let size = view.getUint32(at);
    let start = at + 8;
    if (size === 0) {
      break; // the end of a list
    }
    if (size === 1 && at + 16 <= to) {
      size = Number(view.getBigUint64(at + 8));
      start = at + 16;
    }
    if (size < start - at || at + size > to) {
      throw new CannotFollow();
    }
    boxes.push({ type: nameAt(bytes, at + 4), at, start, end: at + size });
    at += size;
  }
  return boxes;
}

/** Looks through one stretch and takes the place out of it, in the bytes given. */
class Stretch {
  constructor(bytes, file) {
    this.bytes = bytes;
    this.view = viewOf(bytes);
    this.file = file;
    this.hasPlace = false;
    this.hasTrack = false;
    this.mayHaveTrack = false;
  }

  /** Overwrites a stretch; one that is blank already says nothing. */
  fill(start, end, value) {
    const says = this.bytes.subarray(start, end).some((byte) => byte && byte !== 0x20);
    this.hasPlace ||= says;
    this.bytes.fill(value, start, end);
  }

  async boxes(from, to) {
    for (const box of boxesIn(this.bytes, from, to)) {
      if (CONTAINERS.has(box.type)) {
        await this.boxes(box.start, box.end);
      } else if (box.type === "udta") {
        this.userData(box);
      } else if (box.type === "meta") {
        this.metadata(box);
      } else if (box.type === "uuid") {
        this.xmpWithId(box);
      } else if (box.type === "stbl") {
        await this.track(box);
      } else if (box.type === "cmov") {
        throw new CannotFollow(); // a packed description
      } else if (TRACK_BOXES.has(box.type)) {
        this.hasTrack = true;
      }
    }
  }

  userData({ start, end }) {
    for (const box of boxesIn(this.bytes, start, end)) {
      if (PLACE_ENTRIES.has(box.type)) {
        this.fill(box.start, box.end, 0);
        this.bytes.set([0x66, 0x72, 0x65, 0x65], box.at + 4); // "free"
      } else if (box.type === "meta") {
        this.metadata(box);
      } else if (box.type === "XMP_") {
        this.xmp(box.start, box.end);
      }
    }
  }

  metadata({ start, end }) {
    // MP4 has four more bytes here than MOV.
    const isLong = nameAt(this.bytes, start + 8) === "hdlr";
    const boxes = boxesIn(this.bytes, isLong ? start + 4 : start, end);
    const keys = boxes.find(({ type }) => type === "keys");
    const isPlace = new Set();
    if (keys) {
      let at = keys.start + 8;
      for (let index = 1; at + 8 <= keys.end; index += 1) {
        const size = this.view.getUint32(at);
        if (size < 8 || at + size > keys.end) {
          throw new CannotFollow();
        }
        if (PLACE_KEY.test(latin1(this.bytes.subarray(at + 8, at + size)))) {
          isPlace.add(index);
        }
        at += size;
      }
    }
    for (const list of boxes.filter(({ type }) => type === "ilst")) {
      for (const item of boxesIn(this.bytes, list.start, list.end)) {
        if (
          item.type === "\u00a9xyz" ||
          isPlace.has(this.view.getUint32(item.at + 4))
        ) {
          this.blankValues(item);
        }
      }
    }
  }

  blankValues({ start, end }) {
    for (const data of boxesIn(this.bytes, start, end)) {
      const from = data.start + 8;
      if (data.type !== "data" || from >= data.end) {
        continue;
      }
      const kind = this.view.getUint32(data.start);
      this.fill(from, data.end, kind === 1 ? 0x20 : 0);
      if (kind === 2) {
        for (let at = from + 1; at < data.end; at += 2) {
          this.bytes[at] = 0x20;
        }
      }
    }
  }

  xmpWithId({ start, end }) {
    const id = Array.from(this.bytes.subarray(start, start + 16), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    if (id === XMP_ID) {
      this.xmp(start + 16, end);
    }
  }

  xmp(start, end) {
    const text = latin1(this.bytes.subarray(start, end));
    const blank = (value, at) => {
      if (value.trim()) {
        this.fill(start + at, start + at + value.length, 0x20);
      }
    };
    for (const match of text.matchAll(
      new RegExp(`(\\b${XMP_PLACE}\\s*=\\s*)(["'])([^"']*)\\2`, "g"),
    )) {
      blank(match[3], match.index + match[1].length + 1);
    }
    for (const match of text.matchAll(
      new RegExp(`<(${XMP_PLACE})(?:\\s[^>]*)?>([^<]*)</\\1>`, "g"),
    )) {
      const closing = match[1].length + 3;
      blank(match[2], match.index + match[0].length - closing - match[2].length);
    }
  }

  async track({ start, end }) {
    const boxes = boxesIn(this.bytes, start, end);
    const formats = boxes.find(({ type }) => type === "stsd");
    if (!formats) {
      return;
    }
    for (const { type, start: from, end: to } of boxesIn(
      this.bytes,
      formats.start + 8,
      formats.end,
    )) {
      if (
        (type === "mebx" && /\.location\./.test(latin1(this.bytes.subarray(from, to)))) ||
        (type === "gpmd" && (await this.positionsIn(boxes)) === "some")
      ) {
        this.hasTrack = true;
      } else if (
        MIXED_FORMATS.has(type) ||
        (type === "gpmd" && (await this.positionsIn(boxes)) === "unknown") ||
        (type === "rtmd" && (await this.samplesOf(boxes))?.some(hasSonyPosition))
      ) {
        this.mayHaveTrack = true;
      }
    }
  }

  /** Action cameras write this track with their position switched off, too. */
  async positionsIn(boxes) {
    const samples = await this.samplesOf(boxes);
    if (!samples?.every((sample) => latin1(sample).startsWith("DEVC"))) {
      return "unknown";
    }
    return samples.some((sample) => /GPS[59]/.test(latin1(sample))) ? "some" : "none";
  }

  /** What stands at the beginning of the track's first and last stretch. */
  async samplesOf(boxes) {
    const sizes = boxes.find(({ type }) => type === "stsz");
    const offsets = boxes.find(({ type }) => type === "stco" || type === "co64");
    const each = offsets?.type === "co64" ? 8 : 4;
    const count = offsets ? Math.floor((offsets.end - offsets.start - 8) / each) : 0;
    if (!sizes || count < 1) {
      return null;
    }
    const size =
      this.view.getUint32(sizes.start + 4) ||
      (sizes.start + 16 <= sizes.end ? this.view.getUint32(sizes.start + 12) : 0);
    return Promise.all(
      [...new Set([0, count - 1])].map((index) => {
        const entry = offsets.start + 8 + index * each;
        const at =
          each === 8
            ? Number(this.view.getBigUint64(entry))
            : this.view.getUint32(entry);
        return read(this.file, at, at + Math.min(size, MOST_SAMPLE));
      }),
    );
  }
}

/**
 * Whether a stretch of a Sony camera's own track names a latitude or longitude.
 * Items of two bytes number, two bytes length, value: SMPTE RDD 18, by Sony.
 * It doesn't give the numbers for positions, nor the header in MP4; those are
 * as ExifTool and telemetry-parser read them.
 */
function hasSonyPosition(bytes) {
  const view = viewOf(bytes);
  for (let at = bytes.length < 2 ? 0 : view.getUint16(0); at && at + 4 <= bytes.length; ) {
    if (view.getUint32(at) === 0x060e2b34) {
      at += 16; // the name of a set
      continue;
    }
    const item = view.getUint16(at);
    const start = at + 4;
    if (item === 0x8300) {
      at = start; // a list of more items
      continue;
    }
    const end = start + view.getUint16(at + 2);
    if (item === 0 || end > bytes.length) {
      return false;
    }
    if ((item === 0x8502 || item === 0x8504) && end - start === 24) {
      // Degrees, minutes, seconds, each a fraction; all zero without a position.
      const parts = [0, 8, 16].map((part) => ({
        above: view.getUint32(start + part),
        below: view.getUint32(start + part + 4),
      }));
      if (parts.some(({ above, below }) => above && below)) {
        return true;
      }
    }
    at = end;
  }
  return false;
}

async function lookThrough(file) {
  const found = {
    hasPlace: false,
    hasTrack: false,
    mayHaveTrack: false,
    isUnchecked: false,
    pieces: [],
  };
  let hasDescription = false;
  let untouchedFrom = 0;
  let at = 0;

  while (at + 8 <= file.size) {
    const head = await read(file, at, at + 32);
    const view = viewOf(head);
    const type = nameAt(head, 4);
    let size = view.getUint32(0);
    if (size === 1 && head.length >= 16) {
      size = Number(view.getBigUint64(8));
    } else if (size === 0) {
      size = file.size - at;
    }
    if (at === 0 && !FIRST_BOXES.has(type)) {
      throw new CannotFollow();
    }
    if (size < 8 || at + size > file.size) {
      break; // cut off, or something of its own behind the last box
    }
    if (type === "moov" || type === "meta" || type === "uuid" || type === "udta") {
      if (size > MOST_READ) {
        throw new CannotFollow();
      }
      const bytes = await read(file, at, at + size);
      viewOf(bytes).setUint32(0, view.getUint32(0) || size);
      const stretch = new Stretch(bytes, file);
      await stretch.boxes(0, bytes.length);
      viewOf(bytes).setUint32(0, view.getUint32(0));
      found.hasTrack ||= stretch.hasTrack;
      found.mayHaveTrack ||= stretch.mayHaveTrack;
      if (stretch.hasPlace) {
        found.hasPlace = true;
        found.pieces.push(file.slice(untouchedFrom, at), bytes);
        untouchedFrom = at + size;
      }
      hasDescription ||= type === "moov";
    } else if (TRACK_BOXES.has(type)) {
      found.hasTrack = true;
    }
    at += size;
  }
  if (!hasDescription) {
    throw new CannotFollow();
  }
  // Some cameras put data of their own, positions too, behind the last box.
  found.isUnchecked = file.size - at > MOST_LEFT_OVER;
  found.pieces.push(file.slice(untouchedFrom));
  return found;
}

/**
 * @param {File} file
 * @returns {Promise<{ hasPlace: boolean, hasTrack: boolean, mayHaveTrack: boolean, isUnchecked: boolean, withoutPlace: File }>}
 *   hasTrack: it holds a track of positions, which stays in withoutPlace.
 *   mayHaveTrack: the same, but it can't be told whether positions are in it.
 *   isUnchecked: an MP4 or MOV whose build can't be followed, or not to its end.
 *   Without a place, withoutPlace is the file itself.
 */
export async function readVideoPlace(file) {
  const result = {
    hasPlace: false,
    hasTrack: false,
    mayHaveTrack: false,
    isUnchecked: false,
    withoutPlace: file,
  };
  if (typeof file?.slice !== "function") {
    return result;
  }
  try {
    const found = await lookThrough(file);
    result.hasPlace = found.hasPlace;
    result.hasTrack = found.hasTrack;
    result.mayHaveTrack = found.mayHaveTrack;
    result.isUnchecked = found.isUnchecked;
    if (found.hasPlace) {
      result.withoutPlace = new File(found.pieces, file.name, {
        type: file.type,
        lastModified: file.lastModified,
      });
    }
  } catch (error) {
    result.isUnchecked =
      FILE_NAME.test(file.name || "") || FILE_TYPE.test(file.type || "");
  }
  return result;
}
