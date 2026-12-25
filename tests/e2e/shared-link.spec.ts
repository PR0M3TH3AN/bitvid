/**
 * A shared link opens its video on a first visit, whichever app the video was
 * put up with, and the embedded player follows the same rules.
 */

import { test, expect } from "./helpers/bitvidTestFixture";
import { finalizeEvent, generateSecretKey, nip19 } from "nostr-tools";

function otherAppVideo(title: string, extraTags: string[][] = []) {
  return finalizeEvent(
    {
      kind: 21,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["title", title],
        ["imeta", "url https://example.com/other-app.mp4", "m video/mp4"],
        ...extraTags,
      ],
      content: "Put up with another app",
    },
    generateSecretKey(),
  );
}

test.describe("Shared links", () => {
  test("a video from another app opens from its link", async ({
    page,
    gotoApp,
    seedRawEvent,
  }) => {
    const event = otherAppVideo("From another app");
    await seedRawEvent(event);
    await gotoApp(`/?v=${nip19.neventEncode({ id: event.id })}`);

    const player = page.locator("#playerModal");
    await expect(player).not.toHaveClass(/hidden/, { timeout: 60000 });
    await expect(player).toContainText("From another app");
  });

  test("a video put up through bitvid opens from its link", async ({
    page,
    gotoApp,
    seedEvent,
  }) => {
    const { seeded } = await seedEvent({
      title: "Put up through bitvid",
      url: "https://example.com/own.mp4",
      dTag: "shared-link-own",
    });
    await gotoApp(`/?v=${nip19.neventEncode({ id: seeded[0] })}`);

    const player = page.locator("#playerModal");
    await expect(player).not.toHaveClass(/hidden/, { timeout: 60000 });
    await expect(player).toContainText("Put up through bitvid");
  });

  test("an adult video stays closed on its link and in the embedded player", async ({
    page,
    gotoApp,
    seedRawEvent,
  }) => {
    const event = otherAppVideo("Held back", [["content-warning", ""]]);
    await seedRawEvent(event);
    const pointer = nip19.neventEncode({ id: event.id });

    await gotoApp(`/?v=${pointer}`);
    await expect(
      page.getByText("This content has been removed or is not allowed."),
    ).toBeVisible({ timeout: 60000 });
    await expect(page.locator("#playerModal:not(.hidden)")).toHaveCount(0);

    await page.goto(`/embed.html?pointer=${pointer}`);
    await expect(page.locator("#embedStatus")).toHaveText(
      "This content has been removed or is not allowed.",
      { timeout: 60000 },
    );
  });

  test("the embedded player opens a video from another app", async ({
    page,
    gotoApp,
    seedRawEvent,
  }) => {
    const event = otherAppVideo("Embedded from another app");
    await seedRawEvent(event);
    await gotoApp("/");

    await page.goto(
      `/embed.html?pointer=${nip19.neventEncode({ id: event.id })}`,
    );
    await expect(page).toHaveTitle("Embedded from another app | bitvid embed", {
      timeout: 60000,
    });
  });

  test("a link to a video no relay has says so", async ({ page, gotoApp }) => {
    await gotoApp(`/?v=${nip19.neventEncode({ id: "1".repeat(64) })}`);
    await expect(
      page.getByText("This video couldn't be loaded. Try again."),
    ).toBeVisible({ timeout: 60000 });
  });
});
