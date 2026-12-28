import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import RevertModalController, {
  REVERT_AWAY_MESSAGE,
} from "../js/ui/revertModalController.js";
import { createVideoSettingsMenuPanel } from "../js/ui/components/videoMenuRenderers.js";

const PUBKEY = "a".repeat(64);
const video = { id: "v2", pubkey: PUBKEY, videoRootId: "root", tags: [["d", "root"]] };

test("the video's menu has no Revert", () => {
  const { document } = new JSDOM("").window;
  const panel = createVideoSettingsMenuPanel({
    document,
    video,
    capabilities: { canEdit: true, canRevert: true, canDelete: true },
  });
  assert.deepEqual(
    [...panel.querySelectorAll("[data-action]")].map((button) => button.dataset.action),
    ["edit", "delete"],
  );
});

test("no list offers it", async () => {
  for (const file of ["js/ui/views/VideoListView.js", "js/channelProfile.js"]) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    assert.deepEqual(source.match(/canRevert:.*/g), ["canRevert: false,"], file);
  }
});

test("opening or confirming it sends nothing and says that it is away", async () => {
  const sent = [];
  const errors = [];
  let closed = 0;
  const record = (name) => new Proxy({}, { get: (_, key) => async () => sent.push(`${name}.${String(key)}`) });
  const controller = new RevertModalController({
    revertModal: { close: () => { closed += 1; } },
    services: { nostrClient: record("client"), nostrService: record("service") },
    state: { getPubkey: () => PUBKEY },
    ui: { showError: (message) => errors.push(message) },
  });

  await controller.open({ video });
  await controller.handleConfirm({
    detail: { target: { id: "v1", created_at: 1 }, entries: [video], video },
  });

  assert.deepEqual(sent, []);
  assert.equal(closed, 1);
  assert.deepEqual(errors, [REVERT_AWAY_MESSAGE, REVERT_AWAY_MESSAGE]);
});
