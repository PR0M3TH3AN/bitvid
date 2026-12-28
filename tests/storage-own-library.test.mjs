// The storage library that comes with the page, against a stand-in storage on
// this machine. Built by scripts/build-client-s3.mjs.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
let answer = "";
let onPart = null;
const asked = [];
const storage = createServer((request, response) => {
  asked.push([request.method, request.url]);
  request.resume();
  if (onPart && request.method === "PUT") {
    onPart(); // and no answer
    return;
  }
  request.on("end", () => response.end(answer));
});
await new Promise((resolve) => storage.listen(0, "127.0.0.1", resolve));
after(() => {
  storage.closeAllConnections();
  storage.close();
});

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = false;
const { ensureS3SdkLoaded, makeS3Client } = await import("../js/storage/s3-client.js");
const library = await ensureS3SdkLoaded();
globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
const client = makeS3Client({
  endpoint: `http://127.0.0.1:${storage.address().port}`,
  accessKeyId: "sample",
  secretAccessKey: "sample",
  forcePathStyle: true,
});
const list = () => client.send(new library.ListObjectsV2Command({ Bucket: "films", Prefix: "u/" }));
const { listObjects, multipartUpload } = await import("../js/storage/s3-multipart.js");
const { listVideoStorageObjects } = await import("../js/services/r2ServiceHelpers.js");
const page = (files, before = "") =>
  `<?xml version="1.0" encoding="UTF-8"?>${before}<ListBucketResult><IsTruncated>false</IsTruncated>${files}</ListBucketResult>`;

test("everything js/storage/s3-client.js names is in the file", () => {
  const names = Object.entries(library);
  assert.equal(names.length, 14);
  assert.deepEqual(names.filter(([, value]) => typeof value !== "function"), []);
});

test("a full page of 1000 files with special characters in their names is read", async () => {
  const name = (index) => `u/me/${index} ${"\"'<>".repeat(50)} Tom & Ünal.mp4`;
  const escaped = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&apos;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  answer = page(Array.from({ length: 1000 }, (_, index) =>
    `<Contents><Key>${escaped(name(index))}</Key><LastModified>2026-12-25T10:00:00.000Z</LastModified><ETag>&quot;e${index}&quot;</ETag><Size>${index}</Size></Contents>`).join(""));
  const { Contents } = await list();
  assert.deepEqual(Contents.map(({ Key }) => Key), Array.from({ length: 1000 }, (_, index) => name(index)));
  assert.equal(Contents[999].ETag, '"e999"');
  assert.equal(Contents[999].LastModified.toISOString(), "2026-12-25T10:00:00.000Z");
});

const quotes = (files, each) =>
  page(Array.from({ length: files }, (_, index) =>
    `<Contents><Key>${"&quot;".repeat(each)}</Key><ETag>&quot;e${index}&quot;</ETag></Contents>`).join(""));

test("the fullest page there can be is read, and one above it is a failure, not an empty list", async () => {
  // The page asks through the same code as "My Videos".
  const ask = () =>
    listVideoStorageObjects(
      { ensureS3SdkLoaded, makeR2Client: () => client, makeS3Client: () => client, listObjects },
      { npub: "npub1me", credentials: { provider: "cloudflare_r2", accountId: "sample", bucket: "films", accessKeyId: "sample", secretAccessKey: "sample" } },
    );
  answer = quotes(1000, 1024);
  const full = await ask();
  assert.equal(full.ok, true);
  assert.equal(full.keys.length, 1000);
  assert.equal(full.keys[999], '"'.repeat(1024));
  answer = quotes(1010, 1024);
  assert.deepEqual(await ask(), { ok: false, reason: "list-error", keys: [] });
});

test("an answer that defines special characters of its own is refused", async () => {
  answer = page("<Contents><Key>&a;</Key></Contents>", '<!DOCTYPE L [<!ENTITY a "aaaaaaaaaa">]>');
  await assert.rejects(list(), /DOCTYPE/);
});

test("a file name may still look like one", async () => {
  answer = page("<Contents><Key>&lt;!DOCTYPE html&gt;.mp4</Key></Contents>");
  assert.equal((await list()).Contents[0].Key, "<!DOCTYPE html>.mp4");
});

test("an upload and a delete reach the storage", async () => {
  answer = "";
  asked.length = 0;
  const film = { Bucket: "films", Key: "u/me/film.mp4" };
  await client.send(new library.PutObjectCommand({ ...film, Body: new Uint8Array([1, 2, 3]) }));
  await client.send(new library.DeleteObjectCommand(film));
  assert.deepEqual(asked, [["PUT", "/films/u/me/film.mp4?x-id=PutObject"], ["DELETE", "/films/u/me/film.mp4?x-id=DeleteObject"]]);
});

test("a stopped upload stops in the middle of a part, and the storage is told", { timeout: 10000 }, async () => {
  answer = `<?xml version="1.0"?><InitiateMultipartUploadResult><UploadId>one</UploadId></InitiateMultipartUploadResult>`;
  asked.length = 0;
  const stop = new AbortController();
  onPart = () => stop.abort();
  const file = new File([new Uint8Array(11 * 1024 * 1024)], "film.mp4", { type: "video/mp4" });
  try {
    await assert.rejects(
      multipartUpload({ s3: client, bucket: "films", key: "u/me/film.mp4", file, signal: stop.signal }),
      { name: "AbortError" },
    );
  } finally {
    onPart = null;
  }
  assert.deepEqual(
    asked.map(([method, url]) => [method, new URL(url, "http://a").searchParams.get("uploadId")]),
    [["POST", null], ["PUT", "one"], ["DELETE", "one"]],
  );
});

test("its versions are pinned, and its licences come with it", () => {
  const { packages } = JSON.parse(read("scripts/vendor/client-s3/package-lock.json"));
  const licences = read("vendor/client-s3.LICENSE");
  for (const [name, version] of [["@aws-sdk/client-s3", "3.637.0"], ["fast-xml-parser", "4.5.7"]]) {
    assert.equal(packages[`node_modules/${name}`].version, version);
    assert.ok(licences.includes(`${name} ${version}\n`), name);
  }
  assert.match(licences, /Apache License/);
});
