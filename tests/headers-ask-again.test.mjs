// Hosts that follow _headers must not let a browser keep a script or style whose
// name stays the same when its content changes: after a release it would run old
// scripts in the new page.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const rules = [];
for (const line of readFileSync(`${ROOT}/_headers`, "utf8").split("\n")) {
  if (/^\S/.test(line)) {
    const pattern = line.trim().split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    rules.push({ matches: new RegExp(`^${pattern}$`), values: [] });
  } else if (/^\s+cache-control:/i.test(line)) {
    rules.at(-1).values.push(line.split(":").slice(1).join(":").trim());
  }
}
const kept = (path) => [...new Set(rules.filter(({ matches }) => matches.test(path)).flatMap(({ values }) => values))];

test("every script, style and page is asked for again at each load", () => {
  const files = execFileSync("git", ["ls-files", "*.js", "*.css", "*.html"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
  // The build makes this one; git doesn't have it.
  files.push("css/tailwind.generated.css");
  assert.ok(files.filter((file) => file.startsWith("js/")).length > 100);
  for (const file of files) {
    const values = kept(`/${file}`);
    assert.ok(values.length <= 1, `${file} gets two answers: ${values.join(" | ")}`);
    if (!values.length) continue; // The host's own rule.
    assert.match(values[0], /\bmust-revalidate\b/, file);
    assert.match(values[0], /\bmax-age=0\b|\bno-cache\b/, file);
    assert.doesNotMatch(values[0], /\bimmutable\b/, file);
  }
  for (const file of ["/js/app.js", "/css/tailwind.generated.css", "/index.html", "/sw.min.js"]) {
    assert.equal(kept(file).length, 1, file);
  }
});
