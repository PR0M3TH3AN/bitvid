import { test } from "./helpers/bitvidTestFixture";

// Trace only, never for main: who shows the upload button after a sign-out?
test.describe.configure({ retries: 0 });

for (let round = 1; round <= 14; round += 1) {
  test(`sign-out trace ${round}`, async ({ page, gotoApp, loginAs }, info) => {
    test.setTimeout(90000);
    await page.addInitScript(() => {
      const log: string[] = [];
      (window as any).__so = log;
      const note = (text: string) => log.push(`${Math.round(performance.now())}ms ${text}`);
      (window as any).__soNote = note;
      const where = () =>
        (new Error().stack || "")
          .split("\n")
          .filter((line) => line.includes("/js/"))
          .slice(0, 7)
          .map((line) => line.trim().replace(/https?:\/\/[^/]+/g, ""))
          .join(" < ");
      for (const name of ["add", "remove"] as const) {
        const real = DOMTokenList.prototype[name];
        DOMTokenList.prototype[name] = function (...tokens: string[]) {
          if (tokens.includes("hidden") && this === document.getElementById("uploadButton")?.classList) {
            note(`button ${name} hidden | ${where()}`);
          }
          return real.apply(this, tokens);
        };
      }
      window.addEventListener("error", (e) => note(`error ${e.message}`));
      window.addEventListener("unhandledrejection", (e) =>
        note(`rejection ${(e.reason && (e.reason.stack || e.reason.message)) || e.reason}`),
      );
      note(`page start ${location.pathname}${location.hash}`);
    });

    const state = () =>
      page.evaluate(async () => {
        const { getApplication } = await import("/js/applicationContext.js" as any);
        const app: any = getApplication();
        const button = document.getElementById("uploadButton");
        return JSON.stringify({
          app: Boolean(app),
          account: Boolean(app?.pubkey),
          active: Boolean(app?.activeProfilePubkey),
          pendingOut: Boolean(app?._pendingLogout),
          signedIn: app?.isUserLoggedIn?.() ?? null,
          signer: (window as any).__bitvidTest__.getAppState().isLoggedIn,
          shown: Boolean(button && button.getClientRects().length),
        });
      });

    await gotoApp();
    await loginAs(page);
    const button = page.locator('[data-testid="upload-button"]');
    await button.waitFor({ state: "visible", timeout: 10000 });
    const before = await state();
    // As in the real test: not awaited.
    await page.evaluate(() => {
      const note = (window as any).__soNote;
      note("sign-out called");
      (window as any).__bitvidTest__.logout().then(
        () => note("sign-out finished"),
        (error: any) => note(`sign-out failed ${error?.stack || error}`),
      );
    });
    await page.waitForTimeout(100);
    const soon = await state();
    await page.waitForTimeout(15000);
    const later = await state();
    const shown = await button.isVisible();
    const log = await page.evaluate(() => (window as any).__so.join("\n    "));
    console.log(
      `TRACE ${info.project.name} ${round} ${shown ? "STILL SHOWN" : "hidden"}\n  before ${before}\n  soon   ${soon}\n  later  ${later}\n    ${log}\nTRACE-END`,
    );
  });
}
