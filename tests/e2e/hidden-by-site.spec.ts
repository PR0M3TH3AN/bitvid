/**
 * What the site's own list of blocked accounts hides stays hidden for somebody
 * signed in, and signing in saves nothing into their own block list.
 */

import { test, expect } from "./helpers/bitvidTestFixture";
import { finalizeEvent, getPublicKey, nip19 } from "nostr-tools";

const LISTED = Uint8Array.from(Buffer.from("d1".repeat(32), "hex"));
const OTHER = Uint8Array.from(Buffer.from("d2".repeat(32), "hex"));
const MUTED_BEFORE = "e".repeat(64);

const now = () => Math.floor(Date.now() / 1000);
const video = (title: string, key: Uint8Array) =>
  finalizeEvent(
    {
      kind: 30078,
      created_at: now(),
      tags: [["d", title], ["t", "video"], ["title", title], ["s", `nostr:${title}`]],
      content: JSON.stringify({
        version: 3, title, videoRootId: title, mode: "live",
        isPrivate: false, deleted: false, url: "https://example.com/v.mp4",
      }),
    },
    key,
  );
const profile = (name: string, key: Uint8Array) =>
  finalizeEvent({ kind: 0, created_at: now(), tags: [], content: JSON.stringify({ name }) }, key);

const hidden = video("Sample hidden", LISTED);
const shown = video("Sample shown", OTHER);

test("the site's list hides an account everywhere, without touching the person's own", async ({
  page, relay, gotoApp, loginAs, seedRawEvent, testPrivateKey, testPubkey,
}) => {
  const comment = (text: string, key: Uint8Array) =>
    finalizeEvent(
      {
        kind: 1111,
        created_at: now(),
        tags: [
          ["E", shown.id], ["K", "30078"], ["P", shown.pubkey],
          ["e", shown.id], ["k", "30078"], ["p", shown.pubkey],
        ],
        content: text,
      },
      key,
    );
  const own = finalizeEvent(
    { kind: 10000, created_at: now() - 1000, tags: [["p", MUTED_BEFORE]], content: "" },
    Uint8Array.from(Buffer.from(testPrivateKey, "hex")),
  );
  for (const event of [
    hidden, shown, own,
    profile("Sample hidden person", LISTED), profile("Sample shown person", OTHER),
    comment("Comment hidden", LISTED), comment("Comment shown", OTHER),
  ]) {
    await seedRawEvent(event);
  }
  await page.addInitScript((npub) => {
    localStorage.setItem(
      "bitvid_admin_state_v1",
      JSON.stringify({ editors: [], whitelist: [], blacklist: [npub], eventBlacklist: [] }),
    );
  }, nip19.npubEncode(getPublicKey(LISTED)));

  const lists = async () => {
    const events: any[] = await (await fetch(`${(relay as any).httpUrl}/events`)).json();
    return events.filter(({ kind, pubkey }) => kind === 10000 && pubkey === testPubkey);
  };

  // Signing in.
  await gotoApp("/");
  await loginAs(page);
  await expect(page.getByText("Sample shown", { exact: true }).first()).toBeAttached({ timeout: 60000 });
  await page.waitForTimeout(8000);
  expect((await lists()).map(({ id }) => id)).toEqual([own.id]);
  await expect(page.getByText("Sample hidden", { exact: true })).toHaveCount(0);

  // Search, for videos and people.
  await page.evaluate(() => { location.hash = "#view=search&q=Sample"; });
  await expect(page.locator("#searchVideoList").getByText("Sample shown", { exact: true }).first())
    .toBeAttached({ timeout: 60000 });
  await expect(page.locator("#searchChannelList").getByText("Sample shown person").first())
    .toBeAttached({ timeout: 60000 });
  await expect(page.getByText(/^Sample hidden/)).toHaveCount(0);

  // The creator's page.
  await page.evaluate((npub) => { location.hash = `#view=channel-profile&npub=${npub}`; },
    nip19.npubEncode(getPublicKey(LISTED)));
  await page.waitForTimeout(5000);
  await expect(page.getByText("Sample hidden", { exact: true })).toHaveCount(0);

  // Comments under somebody else's video, then a direct link.
  await gotoApp(`/?v=${nip19.neventEncode({ id: shown.id })}`);
  await expect(page.getByText("Comment shown").first()).toBeAttached({ timeout: 60000 });
  await expect(page.getByText("Comment hidden")).toHaveCount(0);
  await gotoApp(`/?v=${nip19.neventEncode({ id: hidden.id })}`);
  await expect(page.getByText(/removed or is not allowed/).first()).toBeVisible({ timeout: 60000 });
  await expect(page.locator("#playerModal:not(.hidden)")).toHaveCount(0);

  expect((await lists()).map(({ id }) => id)).toEqual([own.id]);
});
