// bitvid starts from its own files. No other server is asked for code when the
// page opens; the storage library is fetched only when someone uses their storage.
import "./test-helpers/setup-localstorage.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { JSDOM } from "jsdom";
import { createFeedCoordinator } from "../js/app/feedCoordinator.js";
import { VideoListView } from "../js/ui/views/VideoListView.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(path.join(ROOT, file), "utf8");
const NAMES = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'`]([^"'`]+)["'`]/g;

const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every file the page can load as code, beginning with its own script tags. */
function codeOf(html) {
  const tags = [...read(html).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((found) => found[1]);
  const files = new Set();
  const foreign = tags.filter((src) => /^(https?:)?\/\//.test(src));
  const queue = tags.filter((src) => !foreign.includes(src));
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file) || !existsSync(path.join(ROOT, file))) continue;
    files.add(file);
    for (const [, name] of read(file).matchAll(NAMES)) {
      if (/^(https?:)?\/\//.test(name)) foreign.push(`${file}: ${name}`);
      else if (name.startsWith(".")) queue.push(path.join(path.dirname(file), name));
    }
  }
  return { files, foreign };
}

for (const [html, start] of [["index.html", "js/index.js"], ["embed.html", "js/embed.js"]]) {
  test(`${html}: no code comes from another server`, () => {
    const { files, foreign } = codeOf(html);
    assert.ok(files.has(start) && files.size > 50, `the walk went through ${files.size} files`);
    assert.deepEqual(foreign, []);
    const naming = [...files].filter((file) => /https:\/\/(esm\.sh|unpkg\.com|cdn\.jsdelivr\.net\/npm)/.test(withoutComments(read(file))));
    assert.deepEqual(naming, []);
  });
}

test("the content rules let no other server send code", () => {
  const hosts = (file) => read(file).match(/content="default-src[^"]*script-src ([^;]*);/)[1].split(" ").filter((value) => value.includes("//"));
  assert.deepEqual(hosts("index.html"), []);
  assert.deepEqual(hosts("embed.html"), []);
});

test("the forms load bitvid's own copy of the Nostr library", () => {
  const folder = "components/iframe_forms";
  for (const name of readdirSync(path.join(ROOT, folder)).filter((file) => file.endsWith(".html"))) {
    for (const [, src] of read(`${folder}/${name}`).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
      assert.ok(existsSync(path.join(ROOT, folder, src)), `${name}: ${src}`);
    }
  }
});

test("bitvid's own buffer does what Node's does", async () => {
  const { Buffer: Own } = await import("../vendor/buffer.bundle.min.js");
  assert.notEqual(Own, Buffer);
  const text = "Grüße 🎬";
  assert.equal(Own.from(text).toString("base64"), Buffer.from(text).toString("base64"));
  assert.equal(Own.from("00ff10", "hex").readUInt16BE(1), 0xff10);
  assert.equal(Own.concat([Own.from("a"), Own.from("b")]).toString(), "ab");
  assert.ok(Own.isBuffer(Own.alloc(2)));
});

test("in a page, the Nostr library is bitvid's own file and nothing else is asked for", async () => {
  const asked = [];
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (/^https?:/.test(specifier)) asked.push(specifier);
      return nextResolve(specifier, context);
    },
  });
  const windowBefore = globalThis.window;
  const dom = new JSDOM("<!doctype html><head></head>", { url: "https://bitvid.example/", runScripts: "outside-only" });
  const { window } = dom;
  // The page's script tag: jsdom fetches nothing, so the file is run by hand.
  const append = window.document.head.appendChild.bind(window.document.head);
  window.document.head.appendChild = (node) => {
    append(node);
    asked.push(node.src);
    new Script(readFileSync(fileURLToPath(node.src), "utf8")).runInContext(dom.getInternalVMContext());
    queueMicrotask(() => node.onload());
    return node;
  };
  globalThis.window = window;
  try {
    const { nostrToolsReady } = await import("../js/nostrToolsBootstrap.js?in-a-page");
    const tools = await nostrToolsReady;
    assert.deepEqual(asked.map((url) => path.relative(ROOT, fileURLToPath(url))), ["vendor/nostr-tools.bundle.min.js"]);
    for (const name of ["SimplePool", "finalizeEvent", "getPublicKey", "generateSecretKey", "getEventHash", "verifyEvent"]) {
      assert.equal(typeof tools[name], "function", name);
    }
  } finally {
    hooks.deregister();
    globalThis.window = windowBefore;
  }
});

test("that file seals and opens messages, the new way and the old", async () => {
  const tools = new Function(`${read("vendor/nostr-tools.bundle.min.js")}\n;return NostrTools;`)();
  const [mine, theirs] = [1, 2].map((byte) => new Uint8Array(32).fill(byte));
  const sealed = tools.nip44.encrypt("hello", tools.nip44.getConversationKey(mine, tools.getPublicKey(theirs)));
  assert.equal(tools.nip44.decrypt(sealed, tools.nip44.getConversationKey(theirs, tools.getPublicKey(mine))), "hello");
  const old = await tools.nip04.encrypt(mine, tools.getPublicKey(theirs), "hello");
  assert.equal(await tools.nip04.decrypt(theirs, tools.getPublicKey(mine), old), "hello");
});

test("the storage library is fetched at the first upload, not before, and again after a failure", async () => {
  let fetched = 0;
  let reachable = false;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!specifier.endsWith("/vendor/client-s3.bundle.min.js")) return nextResolve(specifier, context);
      fetched += 1;
      if (!reachable) throw new Error("server can't be reached");
      return { url: "offline:storage-library", shortCircuit: true };
    },
    load(url, context, nextLoad) {
      if (url !== "offline:storage-library") return nextLoad(url, context);
      return { format: "module", shortCircuit: true, source: "export class S3Client { constructor(c) { this.c = c; } }" };
    },
  });
  const wasDisabled = globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__;
  globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = false;
  try {
    const { R2Service } = await import("../js/services/r2Service.js");
    const service = new R2Service();
    const sent = [];
    service.multipartUpload = async ({ s3, key }) => sent.push([s3.constructor.name, key]);
    const upload = () =>
      service.uploadFile({
        file: { name: "film.mp4", type: "video/mp4", size: 3 },
        provider: "cloudflare_r2",
        accountId: "sample",
        bucket: "films",
        key: "film.mp4",
        accessKeyId: "sample",
        secretAccessKey: "sample",
      });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fetched, 0);
    await assert.rejects(upload(), (error) => {
      assert.equal(error.message, "bitvid couldn't load the part it needs for your storage. Reload the page and try again.");
      assert.match(error.cause.message, /can't be reached/);
      return true;
    });
    reachable = true;
    await upload();
    await upload();
    assert.deepEqual(sent, [["S3Client", "film.mp4"], ["S3Client", "film.mp4"]]);
    assert.equal(fetched, 2);
  } finally {
    hooks.deregister();
    globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = wasDisabled;
  }
});

test("an empty list says that no relay can be reached, and only then", async () => {
  const quiet = { log() {}, info() {}, warn() {}, error() {} };
  const { document } = new JSDOM('<!doctype html><div id="list"></div>').window;
  const view = new VideoListView({ document, utils: { dedupeVideos: (videos) => [...videos] } });
  view.mount(document.getElementById("list"));
  const nostrClient = { pool: null };
  const app = Object.assign(
    Object.create(createFeedCoordinator({ devLogger: quiet, userLogger: quiet, nostrClient })),
    { videoListView: view, mountVideoListView: () => view.container, emitFeedImpressions() {}, updateModalSimilarContent() {} },
  );
  const words = async (states) => {
    nostrClient.pool = states && { listConnectionStatus: () => new Map(states) };
    await app.renderVideoList({ videos: [], metadata: {} });
    return view.container.textContent.trim();
  };
  const NOBODY = /^bitvid can't connect right now, .* Check your internet connection, then reload the page\.$/;
  const EMPTY = /^No public videos available yet/;
  assert.match(await words([]), NOBODY);
  assert.match(await words([["wss://one.example", true]]), EMPTY);
  assert.match(await words([["wss://one.example", false]]), NOBODY);
  assert.match(await words([["wss://one.example", false], ["wss://two.example", true]]), EMPTY);
  assert.match(await words(null), EMPTY);
});

test("an invite-only site never asks a visitor to upload the first video", async () => {
  const { document } = new JSDOM('<div id="list"></div>').window;
  const quiet = { info() {}, warn() {}, error() {}, log() {} };
  const view = new VideoListView({
    document,
    utils: { dedupeVideos: (videos) => [...videos] },
    renderers: { getLoadingMarkup: (words) => `<p>${words}</p>` },
  });
  view.mount(document.getElementById("list"));
  const accessControl = { state: "asking", approvedList() { return this.state; }, whitelistMode: () => true };
  const nostrClient = { pool: { listConnectionStatus: () => new Map([["wss://one.example", true]]) } };
  const app = Object.assign(
    Object.create(createFeedCoordinator({ devLogger: quiet, userLogger: quiet, nostrClient, accessControl })),
    { videoListView: view, mountVideoListView: () => view.container, emitFeedImpressions() {}, updateModalSimilarContent() {} },
  );
  const said = () => view.container.textContent.trim();

  await app.renderVideoList({ videos: [], metadata: {} });
  assert.match(said(), /Fetching videos/, "bitvid still asks for the approved creators");

  accessControl.state = "missing";
  await app.drawEmptyListAgain();
  assert.equal(said(), "BitVid can't show its videos right now. Reload the page.");

  accessControl.state = "here";
  await app.renderVideoList({ videos: [], metadata: {} });
  assert.equal(said(), "There are no videos here yet.");

  view.container.textContent = "Another page";
  view.container.remove();
  accessControl.state = "missing";
  await app.drawEmptyListAgain();
  assert.equal(said(), "Another page");
});

test("every place that builds a storage client waits for the library first", () => {
  let places = 0;
  for (const file of ["js/services/r2Service.js", "js/services/r2ServiceHelpers.js"]) {
    const code = read(file);
    for (const { index } of code.matchAll(/= (?:ctx|this)\.makeR2Client\(|= buildProviderClient\(/g)) {
      places += 1;
      assert.match(code.slice(Math.max(0, index - 700), index), /await (ensureS3SdkLoaded|ensureSdk)\(\);/, `${file} at ${index}`);
    }
  }
  assert.equal(places, 6);
});
