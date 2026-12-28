import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const helper = new URL("./test-helpers/end-with-result.mjs", import.meta.url).href;
const exitCode = (body) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import test, { describe, it, before } from "node:test";
       import { endWithResult } from "${helper}";
       setInterval(() => {}, 1000);
       endWithResult();
       ${body}`,
    ],
    { env, timeout: 30000 },
  ).status;
};

test("a file that is ended by force still reports a failed test", () => {
  assert.equal(exitCode(`test("fine", () => {});`), 0);
  assert.equal(exitCode(`test("bad", () => { throw new Error("x"); }); test("fine", () => {});`), 1);
  assert.equal(
    exitCode(`describe("group", () => { before(() => { throw new Error("x"); }); it("one", () => {}); });`),
    1,
  );
});
