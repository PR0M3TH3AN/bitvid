import type { BrowserContext, Page } from "@playwright/test";

// It normally opens in well under a second.
const LIMIT_MS = 5_000;
const TRIES = 3;

/**
 * Now and then Firefox never opens a new, still empty page, and a test would wait
 * for it until its own time is up. No file of the site is asked for by then. So it's
 * asked again, up to three times in all; then the test fails and says why.
 */
export async function openPage(context: BrowserContext): Promise<Page> {
  for (let i = 0; i < TRIES; i += 1) {
    let timer: ReturnType<typeof setTimeout>;
    const opening = context.newPage();
    opening.catch(() => {}); // It may still end once the context closes.
    const tooLate = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, LIMIT_MS, null);
    });
    const page = await Promise.race([opening, tooLate]).finally(() => clearTimeout(timer));
    if (page) return page;
    console.warn(`[openPage] no empty page within ${LIMIT_MS / 1000} s, try ${i + 1} of ${TRIES}`);
  }
  throw new Error(`The browser opened no empty page within ${LIMIT_MS / 1000} s, ${TRIES} times.`);
}
