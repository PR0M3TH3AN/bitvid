/**
 * Accounts and file hosts on the built-in list are never shown, and nothing is
 * asked from such a host. The names here are made up.
 */

import { test, expect } from "./helpers/bitvidTestFixture";
import { finalizeEvent, getPublicKey, nip19 } from "nostr-tools";

const HOST = "never-shown.invalid";
const LISTED = Uint8Array.from(Buffer.from("c1".repeat(32), "hex"));
const OTHER = Uint8Array.from(Buffer.from("c2".repeat(32), "hex"));

const now = () => Math.floor(Date.now() / 1000);
const own = (title: string, fields: Record<string, unknown>, key = OTHER) =>
  finalizeEvent(
    {
      kind: 30078,
      created_at: now(),
      tags: [["d", title], ["t", "video"], ["title", title], ["s", `nostr:${title}`]],
      content: JSON.stringify({
        version: 3,
        title,
        videoRootId: title,
        mode: "live",
        isPrivate: false,
        deleted: false,
        url: "https://example.com/v.mp4",
        ...fields,
      }),
    },
    key,
  );
const otherApp = (title: string, imeta: string[]) =>
  finalizeEvent(
    { kind: 21, created_at: now(), tags: [["title", title], ["imeta", ...imeta]], content: "" },
    OTHER,
  );

const stays = own("Stays in the list", {});
const byAccount = own("Gone one", { thumbnail: "https://example.com/gone.jpg" }, LISTED);
const gone = [
  byAccount,
  own("Gone two", { url: `https://media.${HOST}/v.mp4` }),
  own("Gone three", { thumbnail: `https://${HOST}/p.jpg` }),
  otherApp("Gone four", [`url https://${HOST}/v.mp4`, "m video/mp4", `image https://${HOST}/p.jpg`]),
];

test("nothing on the built-in list is shown or asked for", async ({ page, gotoApp, seedRawEvent }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (new URL(url).hostname.endsWith(HOST) || url.endsWith("/gone.jpg")) asked.push(url);
  });
  for (const event of [...gone, stays]) await seedRawEvent(event);

  // The lists.
  await gotoApp("/");
  await expect(page.getByText("Stays in the list").first()).toBeAttached({ timeout: 60000 });
  await page.waitForTimeout(3000);
  await expect(page.getByText(/^Gone (one|two|three|four)$/)).toHaveCount(0);

  // The creator's own page.
  await gotoApp(`/#view=channel-profile&npub=${nip19.npubEncode(getPublicKey(LISTED))}`);
  await page.waitForTimeout(5000);
  await expect(page.getByText(/^Gone one$/)).toHaveCount(0);

  // Direct links and the embedded player.
  for (const event of gone) {
    const pointer = nip19.neventEncode({ id: event.id });
    await gotoApp(`/?v=${pointer}`);
    await expect(page.getByText("This video isn't available.").first()).toBeVisible({ timeout: 60000 });
    await expect(page.locator("#playerModal:not(.hidden)")).toHaveCount(0);
    await page.goto(`/embed.html?pointer=${pointer}`);
    await expect(page.locator("#embedStatus")).toHaveText("This video isn't available on BitVid.", { timeout: 60000 });
  }
  expect(asked).toEqual([]);
});
