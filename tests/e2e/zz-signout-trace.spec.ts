import { test } from "./helpers/bitvidTestFixture";

// Trace only, never for main: does a sign-out hold, now and after a reload?
test.describe.configure({ retries: 0 });
const CODE = process.env.TRACE_CODE || "?";

for (let round = 1; round <= 24; round += 1) {
  test(`sign-out trace ${round}`, async ({ page, gotoApp, loginAs }, info) => {
    test.setTimeout(90000);
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as any).__so = log;
      const real = DOMTokenList.prototype.remove;
      DOMTokenList.prototype.remove = function (...tokens: string[]) {
        if (tokens.includes("hidden") && this === document.getElementById("uploadButton")?.classList) {
          const auto = (new Error().stack || "").includes("_initAutoLogin");
          log.push(`${Math.round(performance.now())}ms shown${auto ? " by start-up" : ""}`);
        }
        return real.apply(this, tokens);
      };
    });
    const read = () =>
      page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem("bitvid:savedProfiles:v1") || "{}");
        const button = document.getElementById("uploadButton");
        return `button=${button?.getClientRects().length ? "SHOWN" : "hidden"} saved=${saved.activePubkey ? "ACCOUNT" : "none"} [${(window as any).__so.join(", ")}]`;
      });

    await gotoApp();
    await loginAs(page);
    // Exactly as in the real test: visible, then out, nothing in between.
    await page.locator('[data-testid="upload-button"]').waitFor({ state: "visible", timeout: 10000 });
    await page.evaluate(() => {
      (window as any).__so.push(`${Math.round(performance.now())}ms sign-out`);
      (window as any).__bitvidTest__.logout();
    });
    await page.waitForTimeout(10000);
    const after = await read();
    await page.reload();
    await page.waitForTimeout(8000);
    const reloaded = await read();
    console.log(`TRACE ${CODE} ${info.project.name} ${round} | after ${after} | reload ${reloaded}`);
  });
}
