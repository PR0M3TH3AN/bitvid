// Bundles the "buffer" package into a single self-contained file. js/index.js
// loads it at every start, so it comes with the page and not from another server.
// Pinned via the exact devDependency version in package.json.
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vendorDir = path.join(repoRoot, "vendor");

await build({
  bundle: true,
  // The slash means the npm package; without it Node's own module is meant.
  stdin: { contents: 'export { Buffer } from "buffer/";', resolveDir: repoRoot },
  outfile: path.join(vendorDir, "buffer.bundle.min.js"),
  format: "esm",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  logLevel: "info",
});

const licences = await Promise.all(
  ["buffer", "base64-js", "ieee754"].map(async (name) => {
    const text = await readFile(path.join(repoRoot, "node_modules", name, "LICENSE"), "utf8");
    return `${name}\n\n${text.trim()}\n`;
  }),
);
await writeFile(path.join(vendorDir, "buffer.LICENSE"), licences.join("\n---\n\n"));
