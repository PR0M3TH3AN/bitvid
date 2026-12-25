// The storage library that comes with the page, against a stand-in storage on
// this machine. Built by scripts/build-client-s3.mjs.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
let answer = "";
const asked = [];
const storage = createServer((request, response) => {
  asked.push([request.method, request.url]);
  request.resume();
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

test("its versions are pinned, and its licences come with it", () => {
  const { packages } = JSON.parse(read("scripts/vendor/client-s3/package-lock.json"));
  const licences = read("vendor/client-s3.LICENSE");
  for (const [name, version] of [["@aws-sdk/client-s3", "3.637.0"], ["fast-xml-parser", "4.5.7"]]) {
    assert.equal(packages[`node_modules/${name}`].version, version);
    assert.ok(licences.includes(`${name} ${version}\n`), name);
  }
  assert.match(licences, /Apache License/);
});
