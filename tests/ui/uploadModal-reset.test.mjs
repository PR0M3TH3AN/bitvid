import { test, describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { createUiDom } from "./helpers/jsdom-test-helpers.mjs";

describe("UploadModal Reset Logic", () => {
  let dom;
  let UploadModal;

  // Mock StorageService
  const mockStorageService = {
      isUnlocked: () => true,
      unlock: async () => {},
      listConnections: async () => [],
      getConnection: async () => null,
      saveConnection: async () => {},
      isMock: true
  };

  // Mock R2Service
  const mockR2Service = {
      prepareUpload: async () => ({
          settings: {},
          bucketEntry: { bucket: 'test', publicBaseUrl: 'https://test.com' }
      }),
      uploadFile: async () => {
          // Default immediate resolution
          return {};
      }
  };

  const mockHtml = `
      <div id="uploadModal" class="hidden">
        <form id="unifiedUploadForm">
          <button id="btn-mode-upload"></button>
          <button id="btn-mode-external"></button>
          <div id="section-source-upload">
             <button id="btn-storage-settings"></button>
             <div id="section-storage-settings" class="hidden">
                <div id="storage-summary-view" class="hidden"></div>
                <div id="storage-empty-view" class="hidden"></div>
             </div>
             <div id="upload-status-text"></div>
             <div id="upload-percent-text"></div>
             <div id="upload-progress-container"></div>
             <div id="thumbnail-progress-container"></div>
             <div id="upload-results-container"></div>
             <progress id="input-progress"></progress>
             <progress id="input-thumbnail-progress"></progress>
          </div>
          <div id="section-source-external"></div>

          <input id="input-title" />
          <textarea id="input-description"></textarea>
          <input id="input-thumbnail" />
          <input id="input-thumbnail-file" type="file" />
          <input id="input-file" type="file" />
          <input id="input-url" />
          <input id="input-magnet" />

          <input id="result-video-url" />
          <input id="result-magnet" />
          <input id="result-torrent-url" />

          <input id="check-nsfw" type="checkbox" />
          <input id="check-kids" type="checkbox" />
          <input id="check-comments" type="checkbox" />
          <input id="check-summary-unlock" type="checkbox" />

          <button id="btn-advanced-toggle"></button>
          <button id="btn-thumbnail-file"></button>
          <button id="btn-storage-unlock"></button>
          <button id="btn-manage-storage"></button>
          <button id="btn-configure-storage"></button>

          <div id="section-advanced"></div>

          <button id="btn-submit"></button>
          <div id="submit-status"></div>
        </form>
        <button id="closeUploadModal"></button>
      </div>
  `;

  before(async () => {
    process.env.NODE_ENV = 'test';
    dom = createUiDom();
    global.window = dom.window;
    global.self = dom.window;
    global.document = dom.document;
    global.EventTarget = dom.window.EventTarget;
    global.alert = (msg) => { console.log("ALERT CALLED:", msg); };
    global.HTMLElement = dom.window.HTMLElement;
    global.HTMLInputElement = dom.window.HTMLInputElement;
    global.HTMLButtonElement = dom.window.HTMLButtonElement;
    global.HTMLDivElement = dom.window.HTMLDivElement;

    const module = await import("../../js/ui/components/UploadModal.js");
    UploadModal = module.UploadModal;
  });

  beforeEach(() => {
    global.fetch = async () => ({ ok: true, text: async () => mockHtml });
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  after(() => {
    if (dom) dom.cleanup();
  });

  it("should reset upload state and inputs when resetUploads is called", async () => {
      const container = document.createElement("div");
      container.id = "modalContainer";
      document.body.appendChild(container);

      const modal = new UploadModal({
          storageService: mockStorageService,
          r2Service: mockR2Service,
          getCurrentPubkey: () => "pk1",
          removeTrackingScripts: () => {},
          setGlobalModalState: () => {},
      });

      await modal.load({ container });

      // Simulate modified state
      modal.videoUploadState.status = 'complete';
      modal.inputs.file = { value: 'fake-path' }; // Mock input value
      modal.inputs.thumbnail.disabled = true;
      modal.inputs.thumbnail.placeholder = "Selected: file.jpg";

      const initialVideoId = modal.videoUploadId;

      modal.resetUploads();

      // Assertions
      assert.strictEqual(modal.videoUploadState.status, 'idle', "State should be idle");
      assert.strictEqual(modal.inputs.file.value, "", "File input should be cleared");
      assert.strictEqual(modal.inputs.thumbnail.disabled, false, "Thumbnail input should be enabled");
      assert.strictEqual(modal.inputs.thumbnail.placeholder, "https://example.com/thumbnail.jpg", "Thumbnail placeholder should be reset");
      assert.strictEqual(modal.videoUploadId, initialVideoId + 1, "Video upload ID should be incremented");
  });

  it("should guard against zombie callbacks when upload is reset during process", async () => {
      const container = document.createElement("div");
      container.id = "modalContainer2";
      document.body.appendChild(container);

      let resolveUpload;
      const delayedUpload = new Promise(r => { resolveUpload = r; });

      const modal = new UploadModal({
          storageService: mockStorageService,
          r2Service: mockR2Service,
          getCurrentPubkey: () => "pk1",
          removeTrackingScripts: () => {},
          setGlobalModalState: () => {},
      });

      await modal.load({ container });

      // Force configured state
      modal.storageConfigured = true;
      modal.isStorageUnlocked = true;
      modal.activeProvider = "cloudflare_r2";
      modal.activeCredentials = { accountId: 'acc', accessKeyId: 'key', secretAccessKey: 'sec' };

      // handleVideoSelection() drives the upload through this.mediaUploader.uploadVideo
      // — NOT the modal's own generate/resolve helpers — so mock at THAT boundary.
      // Returning the controllable pending promise lets us reset mid-upload and then
      // release a "zombie" completion. This isolates the unit under test (the modal's
      // videoUploadId versioning guard) from real webtorrent/S3, which is what the
      // test intends. Previously the test mocked modal.generateTorrentMetadata /
      // resolveUploadIdentifier (the wrong object), so the mediaUploader still ran
      // real createTorrentMetadata()/hashing on a synthetic file — throwing "invalid
      // input type" as async activity after the test ended.
      modal.mediaUploader.uploadVideo = () => delayedUpload;
      // captureVideoMetadata() does URL.createObjectURL(file), which needs a real
      // Blob; stub it so the synthetic file below doesn't throw an async Blob error.
      modal.captureVideoMetadata = async () => {};

      // Start upload
      const file = { name: "video.mp4" };
      const event = { target: { files: [file], value: "video.mp4" } };

      // Start the async process without awaiting it yet
      const uploadPromise = modal.handleVideoSelection(event);
      // The file is looked at first; the upload begins right after.
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Verify it started
      assert.strictEqual(modal.videoUploadState.status, 'uploading');

      // RESET immediately
      modal.resetUploads();

      // Verify it reset
      assert.strictEqual(modal.videoUploadState.status, 'idle');

      // Now let the upload promise resolve
      resolveUpload({ bucket: 'b', key: 'k' });

      await uploadPromise;

      // Assert that state remains 'idle' and wasn't overwritten by 'complete'
      assert.strictEqual(modal.videoUploadState.status, 'idle', "State should remain idle after zombie completion");
      assert.strictEqual(modal.results.videoUrl.value, "", "Result URL should be empty");
  });

  it("another file stops the running upload, a finished one stays, a cancelled one leaves nothing", async () => {
      const container = document.createElement("div");
      container.id = "modalContainerAnotherFile";
      document.body.appendChild(container);
      const modal = new UploadModal({
          storageService: mockStorageService,
          r2Service: mockR2Service,
          getCurrentPubkey: () => "pk1",
          removeTrackingScripts: () => {},
          setGlobalModalState: () => {},
      });
      await modal.load({ container });
      modal.storageConfigured = true;
      modal.isStorageUnlocked = true;
      const probed = [];
      modal.captureVideoMetadata = async (file) => { probed.push(file); };
      const signals = [];
      const finish = [];
      modal.mediaUploader.uploadVideo = (_, { signal }) => {
          signals.push(signal);
          return new Promise((resolve) => finish.push(resolve));
      };
      const pick = (name) => modal.handleVideoSelection({ target: { files: [{ name }], value: name } });
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

      void pick("first.mp4");
      await tick();
      modal.videoPlaceNote.choose = async () => null; // asked, and cancelled
      await pick("second.mp4");
      assert.equal(signals[0].aborted, true);
      assert.equal(modal.videoUploadState.status, "idle");
      assert.equal(modal.results.videoUrl.value, "");
      assert.deepEqual(probed.map(({ name }) => name), ["first.mp4"]);

      modal.videoPlaceNote.choose = async (file) => file;
      const third = pick("third.mp4");
      await tick();
      finish[1]({ url: "https://films.example/third.mp4", key: "k" });
      await third;
      modal.videoPlaceNote.choose = async () => null;
      await pick("fourth.mp4");
      assert.equal(modal.videoUploadState.status, "complete");
      assert.equal(modal.results.videoUrl.value, "https://films.example/third.mp4");
  });

  it("after a publish that didn't work, a second press uses the same file", async () => {
      const container = document.createElement("div");
      container.id = "modalContainerSecondPress";
      document.body.appendChild(container);
      const pressed = [];
      const modal = new UploadModal({
          storageService: mockStorageService,
          r2Service: mockR2Service,
          getCurrentPubkey: () => "pk1",
          removeTrackingScripts: () => {},
          setGlobalModalState: () => {},
          // The first time the person declines in their signer.
          publishVideoNote: async (payload) => pressed.push(payload) > 1,
      });
      await modal.load({ container });
      modal.storageConfigured = true;
      modal.isStorageUnlocked = true;
      modal.captureVideoMetadata = async () => {};
      let uploads = 0;
      modal.mediaUploader.uploadVideo = async () => {
          uploads += 1;
          return { url: "https://films.example/own.mp4", key: "k" };
      };
      await modal.handleVideoSelection({ target: { files: [{ name: "own.mp4" }], value: "own.mp4" } });
      modal.inputs.title.value = "My film";

      await modal.handleSubmit();
      assert.equal(modal.inputs.title.value, "My film");
      assert.equal(modal.submitButton.disabled, false);
      await modal.handleSubmit();

      assert.equal(uploads, 1);
      assert.equal(pressed.length, 2);
      assert.deepEqual(pressed[1], pressed[0]);
      assert.match(JSON.stringify(pressed[1]), /films\.example\/own\.mp4/);
      assert.equal(modal.inputs.title.value, "", "published, so the form is empty again");
  });

  it("what is published has the length and size of its own film only", async () => {
      const films = { // width, height, seconds
          "track.mp4": [100, 50, 11],
          "own.mp4": [640, 360, 22],
          "slow.mp4": [900, 900, 33],
      };
      const slow = [];
      const before = { createObjectURL: URL.createObjectURL, createElement: document.createElement };
      URL.createObjectURL = ({ name }) => name;
      document.createElement = (tag) => {
          if (tag !== "video") return before.createElement.call(document, tag);
          let ready;
          return {
              addEventListener: (type, run) => { if (type === "loadedmetadata") ready = run; },
              removeAttribute() {},
              load() {},
              set src(name) {
                  [this.videoWidth, this.videoHeight, this.duration] = films[name];
                  if (name === "slow.mp4") slow.push(ready);
                  else queueMicrotask(ready);
              },
          };
      };
      try {
          const container = document.createElement("div");
          document.body.appendChild(container);
          const published = [];
          const errors = [];
          const modal = new UploadModal({
              storageService: mockStorageService,
              r2Service: mockR2Service,
              getCurrentPubkey: () => "pk1",
              removeTrackingScripts: () => {},
              setGlobalModalState: () => {},
              showError: (message) => errors.push(message),
              showSuccess: () => {},
          });
          await modal.load({ container });
          modal.storageConfigured = true;
          modal.isStorageUnlocked = true;
          modal.publish = async (metadata) => { published.push(metadata); };
          modal.deriveExternalWebseed = async () => null;
          const hash = "a".repeat(40);
          const address = (name) => `https://films.example/${name}`;
          modal.mediaUploader.uploadVideo = async ({ name }, { signal }) => {
              if (name === "slow.mp4") {
                  await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
              }
              return { url: address(name), key: name, hasValidInfoHash: true, infoHash: hash, magnet: "" };
          };
          const pick = (name, isCancelled = false) => {
              modal.videoPlaceNote.choose = async (file) => (isCancelled ? null : file);
              return modal.handleVideoSelection({ target: { files: [{ name }], value: name } });
          };
          const publish = async (source) => {
              modal.inputs.title.value = "A film";
              modal.setSourceMode(source);
              await modal.handleSubmit();
              const { url, width, height, duration, infoHash } = published.at(-1);
              return [url, width, height, duration, infoHash];
          };
          const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

          // Cancelled, then an address by hand.
          await pick("track.mp4", true);
          modal.inputs.url.value = address("by-hand.mp4");
          assert.deepEqual(await publish("external"), [address("by-hand.mp4"), 0, 0, 0, ""]);

          // Finished, then another one cancelled: its own.
          await pick("own.mp4");
          await tick();
          await pick("track.mp4", true);
          assert.deepEqual(await publish("upload"), [address("own.mp4"), 640, 360, 22, hash]);

          // Finished, then an address by hand after all: nothing of the finished one.
          assert.deepEqual(await publish("external"), [address("by-hand.mp4"), 0, 0, 0, ""]);

          // One whose length comes late, after the next was chosen.
          const first = pick("slow.mp4");
          await tick();
          await pick("own.mp4");
          slow[0]();
          await first;
          await tick();
          assert.deepEqual(await publish("upload"), [address("own.mp4"), 640, 360, 22, hash]);
          assert.deepEqual(errors, []);
      } finally {
          URL.createObjectURL = before.createObjectURL;
          document.createElement = before.createElement;
      }
  });

  it("should call resetUploads when close is called", async () => {
      const container = document.createElement("div");
      container.id = "modalContainer3";
      document.body.appendChild(container);

      const modal = new UploadModal({
          storageService: mockStorageService,
          r2Service: mockR2Service,
          setGlobalModalState: () => {},
      });
      await modal.load({ container });

      let resetCalled = false;
      const originalReset = modal.resetUploads.bind(modal);
      modal.resetUploads = () => {
          resetCalled = true;
          originalReset();
      };

      modal.close();
      assert.strictEqual(resetCalled, true, "resetUploads should be called on close");
  });
});
