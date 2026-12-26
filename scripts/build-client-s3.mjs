// Bundles the storage library into a single file of our own. js/storage/s3-client.js
// loads it when somebody uses their own storage. The versions are pinned in
// scripts/vendor/client-s3; run "npm ci --ignore-scripts" in there first.
import { build } from "esbuild";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(repoRoot, "scripts/vendor/client-s3");
const vendorDir = path.join(repoRoot, "vendor");

// The XML reader stops after 1000 special characters in one answer. A page of a
// file list has up to 1000 files, a name has up to 1024 characters, and the ETag
// has two quotation marks. The rest of the answer gets room for 4000. An answer
// that defines special characters of its own is refused: no storage sends one.
const LIMIT = 1000 * (1024 + 2) + 4000;
const READER = /parseXmlBody\.js$/;
const CHANGES = [
  ["htmlEntities: true,", `htmlEntities: true, processEntities: { enabled: true, maxTotalExpansions: ${LIMIT} },`],
  ["if (encoded.length) {", 'if (encoded.length) { if (/<!DOCTYPE/i.test(encoded)) throw new Error("Unexpected DOCTYPE in a storage answer");'],
];
let readers = 0;

const { metafile } = await build({
  bundle: true,
  entryPoints: [path.join(sourceDir, "entry.mjs")],
  outfile: path.join(vendorDir, "client-s3.bundle.min.js"),
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  legalComments: "none",
  metafile: true,
  absWorkingDir: repoRoot,
  logLevel: "info",
  plugins: [{
    name: "xml-reader-limits",
    setup({ onLoad }) {
      onLoad({ filter: READER }, async ({ path: file }) => {
        let contents = await readFile(file, "utf8");
        for (const [from, to] of CHANGES) {
          if (contents.split(from).length !== 2) throw new Error(`${file}: "${from}" isn't there exactly once`);
          contents = contents.replace(from, () => to);
        }
        readers += 1;
        return { contents };
      });
    },
  }],
});
if (readers !== 1) throw new Error(`${readers} XML readers changed, expected 1`);

const folders = new Set(
  Object.keys(metafile.inputs)
    .map((file) => file.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1])
    .filter(Boolean),
);
const byText = new Map();
for (const folder of [...folders].sort()) {
  const { name, version, license } = JSON.parse(await readFile(path.join(repoRoot, folder, "package.json"), "utf8"));
  const file = (await readdir(path.join(repoRoot, folder))).find((entry) => /^licen[sc]e/i.test(entry));
  const text = file ? (await readFile(path.join(repoRoot, folder, file), "utf8")).replace(/\r\n/g, "\n").trim() : `Licence: ${license}`;
  byText.set(text, [...(byText.get(text) || []), `${name} ${version}`]);
}
await writeFile(
  path.join(vendorDir, "client-s3.LICENSE"),
  [...byText].map(([text, names]) => `${names.join("\n")}\n\n${text}\n`).join("\n---\n\n"),
);
