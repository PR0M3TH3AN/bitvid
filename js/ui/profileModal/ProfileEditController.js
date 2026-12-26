import { changedElsewhere, fieldsOf, readOwnProfile, saveOwnProfile } from "../../ownProfile.js";
import { askAboutFirstProfile } from "../firstListQuestion.js";
import { buildPublicUrl, buildR2Key } from "../../r2.js";
import { devLogger } from "../../utils/logger.js";
import {
  BANNER_LONGEST_SIDE,
  PICTURE_LONGEST_SIDE,
  pictureErrorText,
  pictureToPublish,
} from "../../utils/pictureToPublish.js";

const NOT_LOADED =
  "bitvid couldn't load your profile. Nothing was changed. Try again.";
const INPUTS = {
  name: ["editNameInput", "Username"],
  display_name: ["editDisplayNameInput", "Display Name"],
  about: ["editAboutInput", "About"],
  website: ["editWebsiteInput", "Website"],
  nip05: ["editNip05Input", "NIP-05 Verification"],
  lud16: ["editLud16Input", "Lightning Address"],
  picture: ["editPictureInput", "Profile Picture URL"],
  banner: ["editBannerInput", "Banner Image URL"],
};

/** Is there more here than what stands in for a profile that wasn't found? */
const isKept = (profile) =>
  Boolean(profile && (profile.about || profile.lud16 || profile.banner || profile.website)) ||
  Boolean(profile?.name && !["Unknown", "User"].includes(profile.name));

export class ProfileEditController {
  constructor(mainController, { preparePicture = pictureToPublish } = {}) {
    this.mainController = mainController;
    this.preparePicture = preparePicture;

    this.profileEditBtn = null;
    this.profileEditBackBtn = null;
    this.editNameInput = null;
    this.editDisplayNameInput = null;
    this.editAboutInput = null;
    this.editWebsiteInput = null;
    this.editNip05Input = null;
    this.editLud16Input = null;
    this.editPictureInput = null;
    this.editBannerInput = null;

    this.editPictureFile = null;
    this.editPictureUploadBtn = null;
    this.editPictureStorageHint = null;
    this.editPictureConfigureLink = null;

    this.editBannerFile = null;
    this.editBannerUploadBtn = null;
    this.editBannerStorageHint = null;
    this.editBannerConfigureLink = null;

    this.editSaveBtn = null;
    this.editCancelBtn = null;
    this.editStatusText = null;
    this.editLoadStatus = null;
    this.editRetryBtn = null;

    // The profile the form was filled from: { pubkey, profile }. Null until it's read.
    this.filledFrom = null;
    this.shown = {}; // The form's fields as they were filled.
    this.hasStorage = false;
    this.saving = false;
    this.opened = 0;
  }

  cacheDomReferences() {
    this.profileEditBtn = document.getElementById("profileEditBtn") || null;
    this.profileEditBackBtn = document.getElementById("profileEditBackBtn") || null;

    this.editNameInput = document.getElementById("editNameInput") || null;
    this.editDisplayNameInput = document.getElementById("editDisplayNameInput") || null;
    this.editAboutInput = document.getElementById("editAboutInput") || null;
    this.editWebsiteInput = document.getElementById("editWebsiteInput") || null;
    this.editNip05Input = document.getElementById("editNip05Input") || null;
    this.editLud16Input = document.getElementById("editLud16Input") || null;
    this.editPictureInput = document.getElementById("editPictureInput") || null;
    this.editBannerInput = document.getElementById("editBannerInput") || null;

    this.editPictureFile = document.getElementById("editPictureFile") || null;
    this.editPictureUploadBtn = document.getElementById("editPictureUploadBtn") || null;
    this.editPictureStorageHint = document.getElementById("editPictureStorageHint") || null;
    this.editPictureConfigureLink = document.getElementById("editPictureConfigureLink") || null;

    this.editBannerFile = document.getElementById("editBannerFile") || null;
    this.editBannerUploadBtn = document.getElementById("editBannerUploadBtn") || null;
    this.editBannerStorageHint = document.getElementById("editBannerStorageHint") || null;
    this.editBannerConfigureLink = document.getElementById("editBannerConfigureLink") || null;

    this.editSaveBtn = document.getElementById("editSaveBtn") || null;
    this.editCancelBtn = document.getElementById("editCancelBtn") || null;
    this.editStatusText = document.getElementById("editStatusText") || null;
    this.editLoadStatus = document.getElementById("editLoadStatus") || null;
    this.editRetryBtn = document.getElementById("editRetryBtn") || null;

    // Backwards compatibility aliases
    this.mainController.profileEditBtn = this.profileEditBtn;
    this.mainController.profileEditBackBtn = this.profileEditBackBtn;
    this.mainController.editNameInput = this.editNameInput;
    this.mainController.editDisplayNameInput = this.editDisplayNameInput;
    this.mainController.editAboutInput = this.editAboutInput;
    this.mainController.editWebsiteInput = this.editWebsiteInput;
    this.mainController.editNip05Input = this.editNip05Input;
    this.mainController.editLud16Input = this.editLud16Input;
    this.mainController.editPictureInput = this.editPictureInput;
    this.mainController.editBannerInput = this.editBannerInput;
    this.mainController.editPictureFile = this.editPictureFile;
    this.mainController.editPictureUploadBtn = this.editPictureUploadBtn;
    this.mainController.editPictureStorageHint = this.editPictureStorageHint;
    this.mainController.editPictureConfigureLink = this.editPictureConfigureLink;
    this.mainController.editBannerFile = this.editBannerFile;
    this.mainController.editBannerUploadBtn = this.editBannerUploadBtn;
    this.mainController.editBannerStorageHint = this.editBannerStorageHint;
    this.mainController.editBannerConfigureLink = this.editBannerConfigureLink;
    this.mainController.editSaveBtn = this.editSaveBtn;
    this.mainController.editCancelBtn = this.editCancelBtn;
    this.mainController.editStatusText = this.editStatusText;
  }

  registerEventListeners() {
    if (this.profileEditBtn instanceof HTMLElement) {
      this.profileEditBtn.addEventListener("click", () => {
        this.handleEditProfile();
      });
    }

    if (this.profileEditBackBtn instanceof HTMLElement) {
      this.profileEditBackBtn.addEventListener("click", () => {
        this.mainController.selectPane("account");
      });
    }

    if (this.editCancelBtn instanceof HTMLElement) {
      this.editCancelBtn.addEventListener("click", () => {
        this.mainController.selectPane("account");
      });
    }

    if (this.editSaveBtn instanceof HTMLElement) {
      this.editSaveBtn.addEventListener("click", () => {
        void this.handleSaveProfile();
      });
    }

    if (this.editRetryBtn instanceof HTMLElement) {
      this.editRetryBtn.addEventListener("click", () => {
        void this.populateEditPane();
      });
    }

    for (const [name] of Object.values(INPUTS)) {
      this[name]?.addEventListener?.("input", () => this.updateSaveButton());
    }

    if (this.editPictureUploadBtn instanceof HTMLElement) {
      this.editPictureUploadBtn.addEventListener("click", () => {
        if (this.editPictureFile) this.editPictureFile.click();
      });
    }

    if (this.editPictureFile instanceof HTMLElement) {
      this.editPictureFile.addEventListener("change", () => {
        void this.handleUpload("picture");
      });
    }

    if (this.editBannerUploadBtn instanceof HTMLElement) {
      this.editBannerUploadBtn.addEventListener("click", () => {
        if (this.editBannerFile) this.editBannerFile.click();
      });
    }

    if (this.editBannerFile instanceof HTMLElement) {
      this.editBannerFile.addEventListener("change", () => {
        void this.handleUpload("banner");
      });
    }

    if (this.editPictureConfigureLink instanceof HTMLElement) {
      this.editPictureConfigureLink.addEventListener("click", (e) => {
        e.preventDefault();
        this.mainController.selectPane("storage");
      });
    }

    if (this.editBannerConfigureLink instanceof HTMLElement) {
      this.editBannerConfigureLink.addEventListener("click", (e) => {
        e.preventDefault();
        this.mainController.selectPane("storage");
      });
    }
  }

  handleEditProfile() {
    this.mainController.selectPane("edit");
    void this.populateEditPane();
  }

  activePubkey() {
    return this.mainController.normalizeHexPubkey(this.mainController.getActivePubkey());
  }

  /** Fills the form from the newest profile the relays have. Until then it can't be saved. */
  async populateEditPane() {
    const pubkey = this.activePubkey();
    if (!pubkey) {
      return;
    }

    const opened = (this.opened += 1);
    this.filledFrom = null;
    this.fill(fieldsOf({}));
    this.setLoadState("Loading your profile…");
    this.showStatus("");
    void this.checkStorageForUploads(pubkey);

    const profile = await this.readProfile(pubkey);
    if (opened !== this.opened) {
      return;
    }
    if (!profile) {
      this.setLoadState(NOT_LOADED, { retry: true });
      return;
    }
    this.filledFrom = { pubkey, profile };
    this.fill(fieldsOf(profile.data));
    this.setLoadState(profile.event ? "" : "You have no profile yet. Fill in what you like.");
  }

  async readProfile(pubkey) {
    const profile = await readOwnProfile(pubkey).catch((error) => {
      devLogger.warn("[profile] Couldn't read the profile to edit", error);
      return null;
    });
    // This browser has shown one before, so there is one.
    const kept = this.mainController.services.getProfileCacheEntry?.(pubkey)?.profile;
    return profile && !profile.event && isKept(kept) ? null : profile;
  }

  fill(values) {
    for (const [field, [name]] of Object.entries(INPUTS)) {
      if (this[name]) {
        this[name].value = values[field];
        this.shown[field] = this[name].value; // Some inputs tidy up line breaks.
      }
    }
  }

  setLoadState(text, { retry = false } = {}) {
    for (const [name] of Object.values(INPUTS)) {
      if (this[name]) this[name].disabled = !this.filledFrom;
    }
    if (this.editLoadStatus) this.editLoadStatus.textContent = text;
    this.editRetryBtn?.classList?.toggle("hidden", !retry);
    this.updateUploadButtons();
    this.updateSaveButton();
  }

  showStatus(text) {
    if (this.editStatusText) this.editStatusText.textContent = text;
  }

  /** Only what the person changed. */
  changes() {
    if (!this.filledFrom) {
      return {};
    }
    const changes = {};
    for (const [field, [name]] of Object.entries(INPUTS)) {
      const value = this[name]?.value;
      if (value !== undefined && value.trim() !== this.shown[field].trim()) {
        changes[field] = value.trim();
      }
    }
    return changes;
  }

  updateSaveButton() {
    if (this.editSaveBtn) {
      this.editSaveBtn.disabled = this.saving || !Object.keys(this.changes()).length;
      this.editSaveBtn.textContent = this.saving ? "Saving..." : "Save Profile";
    }
  }

  async checkStorageForUploads(pubkey) {
    const r2Service = this.mainController.services.r2Service;
    if (!r2Service) return;

    let hasStorage = false;
    try {
      const credentials = await r2Service.resolveConnection(pubkey);
      hasStorage = !!credentials;
    } catch (e) {
      hasStorage = false;
    }

    this.hasStorage = hasStorage;
    for (const hint of [this.editPictureStorageHint, this.editBannerStorageHint]) {
      hint?.classList.toggle("hidden", hasStorage);
    }
    this.updateUploadButtons();
  }

  updateUploadButtons() {
    const canUpload = this.hasStorage && Boolean(this.filledFrom);
    for (const button of [this.editPictureUploadBtn, this.editBannerUploadBtn]) {
      if (button) {
        button.disabled = !canUpload;
        if (canUpload) button.removeAttribute("aria-disabled");
        else button.setAttribute("aria-disabled", "true");
      }
    }
  }

  async handleUpload(type) {
    const pubkey = this.mainController.normalizeHexPubkey(this.mainController.getActivePubkey());
    if (!pubkey) return;

    const r2Service = this.mainController.services.r2Service;
    if (!r2Service) return;

    const fileInput =
      type === "picture" ? this.editPictureFile : this.editBannerFile;
    const urlInput =
      type === "picture" ? this.editPictureInput : this.editBannerInput;
    const uploadBtn =
      type === "picture" ? this.editPictureUploadBtn : this.editBannerUploadBtn;

    if (!fileInput || !fileInput.files.length) return;
    const chosenFile = fileInput.files[0];

    try {
      if (uploadBtn) {
        uploadBtn.disabled = true;
        uploadBtn.textContent = "Uploading...";
      }

      const credentials = await r2Service.resolveConnection(pubkey);
      if (!credentials) {
        this.mainController.showError("Storage configuration missing.");
        return;
      }

      const file = await this.preparePicture(chosenFile, {
        longestSide:
          type === "banner" ? BANNER_LONGEST_SIDE : PICTURE_LONGEST_SIDE,
      });
      // Every picture has the same name: without the time, a new one would take
      // the place of the last, and browsers would go on showing that.
      const key = buildR2Key(pubkey, file, Date.now());
      await r2Service.uploadFile({
        file,
        ...credentials,
        bucket: credentials.bucket,
        key,
      });

      const url = buildPublicUrl(credentials.baseDomain, key);
      if (urlInput) urlInput.value = url;
      this.updateSaveButton();

      fileInput.value = "";
    } catch (error) {
      this.mainController.showError(
        pictureErrorText(error, "Upload failed: " + (error.message || "Unknown error")),
      );
      fileInput.value = ""; // so the next choice is noticed
      devLogger.error("Upload error:", error);
    } finally {
      if (uploadBtn) {
        uploadBtn.disabled = false;
        uploadBtn.textContent = "Upload";
      }
    }
  }

  async handleSaveProfile() {
    const from = this.filledFrom;
    const changes = this.changes();
    if (this.saving || !Object.keys(changes).length) return;
    if (from.pubkey !== this.activePubkey()) {
      void this.populateEditPane(); // Another account is signed in by now.
      return;
    }

    this.saving = true;
    this.showStatus("");
    this.updateSaveButton();
    try {
      // Another app may have saved it since the form was opened.
      const latest = await this.readProfile(from.pubkey);
      if (from !== this.filledFrom || from.pubkey !== this.activePubkey()) return;
      if (!latest) {
        this.showStatus(NOT_LOADED);
        return;
      }
      const elsewhere = changedElsewhere(changes, from.profile.data, latest.data);
      if (elsewhere.length) {
        this.takeOver(from.pubkey, latest, changes, elsewhere);
        return;
      }
      if (!latest.event && !latest.isNew) {
        const answer = await askAboutFirstProfile(latest);
        if (answer === "again") {
          this.saving = false;
          return await this.handleSaveProfile();
        }
        if (answer !== "start" || from !== this.filledFrom) return;
      }

      const signed = await saveOwnProfile(from.pubkey, latest, changes);
      this.mainController.services.nostrClient?.handleEvent?.(signed);
      if (from === this.filledFrom) this.filledFrom = null;
      this.mainController.showSuccess("Profile updated!");
      this.mainController.selectPane("account");
      this.mainController.renderSavedProfiles();
    } catch (error) {
      this.mainController.showError("Failed to save profile: " + error.message);
    } finally {
      this.saving = false;
      this.updateSaveButton();
    }
  }

  /** The newer profile is under the form now; what the person typed stays in it. */
  takeOver(pubkey, latest, changes, elsewhere) {
    this.filledFrom = { pubkey, profile: latest };
    const values = fieldsOf(latest.data);
    this.fill(values);
    for (const [field, value] of Object.entries(changes)) {
      this[INPUTS[field][0]].value = value;
    }
    const news = elsewhere
      .map((field) => `${INPUTS[field][1]} is now ${values[field] ? `"${values[field]}"` : "empty"}.`)
      .join(" ");
    this.showStatus(
      `Another app changed your profile in the meantime. ${news} Nothing was saved. Press "Save Profile" again to use what you typed.`,
    );
  }
}
