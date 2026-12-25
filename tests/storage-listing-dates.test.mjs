// The storage says when each file was put there, and the listing passes it on.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The page loads this library from another server; here a small stand-in answers.
const LIBRARY = "https://esm.sh/@aws-sdk/client-s3";
const STAND_IN = "data:text/javascript,export class ListObjectsV2Command { constructor(input) { this.input = input; } }";
registerHooks({
  resolve: (name, context, next) =>
    name.startsWith(LIBRARY) ? { url: STAND_IN, shortCircuit: true } : next(name, context),
});
const disabled = globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__;
globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = false;
const { ensureS3SdkLoaded } = await import("../js/storage/s3-client.js");
await ensureS3SdkLoaded();
globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = disabled;
const { listObjects } = await import("../js/storage/s3-multipart.js");

test("each file comes with the time it was put there, over every page", async () => {
  const pages = [
    { Contents: [{ Key: "a", LastModified: new Date(5000) }], IsTruncated: true, NextContinuationToken: "2" },
    { Contents: [{ Key: "b", LastModified: "1970-01-01T00:00:09.000Z" }, { Key: "c" }] },
  ];
  const s3 = { send: async ({ input }) => pages[input.ContinuationToken ? 1 : 0] };
  assert.deepEqual(await listObjects({ s3, bucket: "b", prefix: "u/me/" }), [
    { key: "a", putAt: 5000 },
    { key: "b", putAt: 9000 },
    { key: "c", putAt: null },
  ]);
});
