// js/utils/pictureToPublish.js
//
// Makes a chosen picture ready to be published: the right way up, no larger
// than a page needs, and only the picture itself. It is drawn anew in this
// browser and the drawing is what gets uploaded, never the chosen file. Moving
// pictures would stand still that way; they keep their frames as they are and
// only what stands beside the frames is left out.

export const PICTURE_LONGEST_SIDE = 1600;
export const BANNER_LONGEST_SIDE = 2000;
export const PICTURE_NOT_READY = "picture-not-ready";

const QUALITY = 0.9;
const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
const PICTURE_NAME = /\.(jpe?g|png|webp|gif|avif|hei[cf]|bmp|svg|tiff?)$/i;

function notReady(message) {
  const error = new Error(message);
  error.code = PICTURE_NOT_READY;
  return error;
}

/** What to show for a failed upload: our own reason, else the given sentence. */
export function pictureErrorText(error, otherwise) {
  return error?.code === PICTURE_NOT_READY ? error.message : otherwise;
}

export function isPictureFile(file) {
  return (
    /^image\//i.test(file?.type || "") || PICTURE_NAME.test(file?.name || "")
  );
}

/** The size to draw at: never larger than the picture is. */
export function fitWithin(width, height, longestSide) {
  const scale = Math.min(1, longestSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const text = (bytes, start, end) =>
  String.fromCharCode(...bytes.subarray(start, end));

const viewOf = (bytes) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function joined(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const GIF_KEPT_APPLICATIONS = new Set(["NETSCAPE2.0", "ANIMEXTS1.0"]);

function movingGif(bytes) {
  const colours = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const afterBlocks = (at) => {
    while (at < bytes.length && bytes[at] !== 0) {
      at += bytes[at] + 1;
    }
    return at + 1;
  };

  let at = 13 + colours(bytes[10]);
  const parts = [bytes.subarray(0, at)];
  let frames = 0;
  while (at < bytes.length && bytes[at] !== 0x3b) {
    const start = at;
    let isKept = true;
    if (bytes[at] === 0x2c) {
      frames += 1;
      at = afterBlocks(at + 11 + colours(bytes[at + 9]));
    } else if (bytes[at] === 0x21) {
      const label = bytes[at + 1];
      isKept =
        label === 0xf9 ||
        (label === 0xff &&
          GIF_KEPT_APPLICATIONS.has(text(bytes, at + 3, at + 14)));
      at = afterBlocks(at + 2);
    } else {
      return null;
    }
    if (at > bytes.length) {
      return null;
    }
    if (isKept) {
      parts.push(bytes.subarray(start, at));
    }
  }
  return frames > 1 ? joined([...parts, Uint8Array.of(0x3b)]) : null;
}

const PNG_KEPT = new Set(
  "IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT bKGD pHYs acTL fcTL fdAT".split(" "),
);

function movingPng(bytes) {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 8)];
  let isMoving = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const type = text(bytes, at + 4, at + 8);
    const next = at + 12 + view.getUint32(at);
    if (next > bytes.length) {
      return null;
    }
    isMoving ||= type === "acTL";
    if (PNG_KEPT.has(type)) {
      parts.push(bytes.subarray(at, next));
    }
    if (type === "IEND") {
      return isMoving ? joined(parts) : null;
    }
    at = next;
  }
  return null;
}

const WEBP_KEPT = new Set(["VP8X", "ICCP", "ANIM", "ANMF"]);

function movingWebp(bytes) {
  const view = viewOf(bytes);
  const parts = [bytes.slice(0, 12)];
  let isMoving = false;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const type = text(bytes, at, at + 4);
    const size = view.getUint32(at + 4, true);
    const next = at + 8 + size + (size % 2);
    if (next > bytes.length) {
      return null;
    }
    if (WEBP_KEPT.has(type)) {
      const part = bytes.slice(at, next);
      if (type === "VP8X") {
        isMoving = Boolean(part[8] & 0x02);
        part[8] &= ~0x0c; // no longer announces what was left out
      }
      parts.push(part);
    }
    at = next;
  }
  if (!isMoving) {
    return null;
  }
  const out = joined(parts);
  viewOf(out).setUint32(4, out.length - 8, true);
  return out;
}

/** A moving picture with nothing but its frames; null for any other file. */
export function movingPictureOnly(bytes) {
  if (bytes.length < 20) {
    return null;
  }
  let type = "";
  let only = null;
  if (/^GIF8[79]a$/.test(text(bytes, 0, 6))) {
    type = "image/gif";
    only = movingGif(bytes);
  } else if (viewOf(bytes).getUint32(0) === 0x89504e47) {
    type = "image/png";
    only = movingPng(bytes);
  } else if (text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 12) === "WEBP") {
    type = "image/webp";
    only = movingWebp(bytes);
  }
  return only ? { bytes: only, type } : null;
}

async function openPicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error("The picture has no size.");
    }
    return image;
  } catch (error) {
    throw notReady(
      /hei[cf]$/i.test(file.type || file.name || "")
        ? "This browser can't open HEIC photos, so it wasn't uploaded. Save it as a JPEG and choose that."
        : "bitvid couldn't open this picture, so it wasn't uploaded. Try a JPEG or PNG.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasOf(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: true }) };
}

/** Some browsers hand back made-up colours instead of what was drawn. */
function givesBackWhatWasDrawn() {
  const { context } = canvasOf(8, 8);
  if (!context) {
    return false;
  }
  context.fillStyle = "rgb(200, 60, 120)";
  context.fillRect(0, 0, 8, 8);
  const { data } = context.getImageData(0, 0, 8, 8);
  return data.every((value, i) => Math.abs(value - [200, 60, 120, 255][i % 4]) < 12);
}

function isSeeThrough(context, { width, height }) {
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) {
      return true;
    }
  }
  return false;
}

/** Draws the picture and returns the drawing as { blob, type }. */
async function drawPicture(file, longestSide) {
  const image = await openPicture(file);
  if (!givesBackWhatWasDrawn()) {
    throw notReady(
      "This browser doesn't let bitvid draw your picture, so it wasn't uploaded. Allow this page to use canvas, or paste the address of a picture instead.",
    );
  }
  // An <img> is drawn the right way up, however the camera was held.
  const size = fitWithin(image.naturalWidth, image.naturalHeight, longestSide);
  const { canvas, context } = canvasOf(size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, size.width, size.height);
  // Where a browser can't write WebP it writes PNG, which is see-through too.
  const type = isSeeThrough(context, size) ? "image/webp" : "image/jpeg";
  const blob = await new Promise((resolve) => {
    canvas.toBlob(resolve, type, QUALITY);
  });
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/**
 * @param {File} file the picture as it was chosen
 * @param {{ longestSide?: number, open?: Function, draw?: Function }} [options]
 *   open and draw are for tests without a browser
 * @returns {Promise<File>} the picture to upload
 * @throws an error with code PICTURE_NOT_READY and a sentence to show; then
 *   nothing may be uploaded
 */
export async function pictureToPublish(
  file,
  { longestSide = PICTURE_LONGEST_SIDE, open = openPicture, draw = drawPicture } = {},
) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    throw notReady("bitvid couldn't read this picture, so it wasn't uploaded. Choose it again.");
  }

  let made = null;
  const moving = movingPictureOnly(bytes);
  if (moving) {
    made = new Blob([moving.bytes], { type: moving.type });
    await open(made);
  } else {
    try {
      made = await draw(file, longestSide);
    } catch (error) {
      if (error?.code === PICTURE_NOT_READY) {
        throw error;
      }
      // Falls through to the sentence below.
    }
  }

  const extension = EXTENSIONS[made?.type];
  if (!extension || !made.size) {
    throw notReady("bitvid couldn't make this picture ready, so it wasn't uploaded. Try a JPEG or PNG.");
  }
  const name = (file.name || "").replace(/\.[^.]*$/, "") || "picture";
  return new File([made], `${name}.${extension}`, { type: made.type });
}
