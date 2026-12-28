// js/accessControl.js

import {
  ADMIN_EDITORS_NPUBS,
  ADMIN_SUPER_NPUB,
  getWhitelistMode,
  setWhitelistMode as persistWhitelistMode,
  ADMIN_WHITELIST_MODE_STORAGE_KEY,
  isLockdownMode,
} from "./config.js";
import {
  loadAdminState,
  persistAdminState,
  readCachedAdminState,
  readHeldAdminState,
} from "./adminListStore.js";
import { ensureNostrTools } from "./nostr/toolkit.js";
import {
  normalizeEventId,
  normalizeEventIdList,
} from "./adminEventBlacklistHelpers.js";
import { userLogger } from "./utils/logger.js";

const HEX_KEY_PATTERN = /^[0-9a-f]{64}$/i;

function normalizeNpub(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeHexKey(value) {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim().toLowerCase();
  return HEX_KEY_PATTERN.test(trimmed) ? trimmed : "";
}

function bytesToHex(bytes) {
  if (!bytes || typeof bytes !== "object") {
    return "";
  }

  if (typeof bytes.length !== "number") {
    return "";
  }

  let hex = "";
  for (const byte of Array.from(bytes)) {
    const normalized = Number(byte);
    if (!Number.isInteger(normalized) || normalized < 0 || normalized > 255) {
      return "";
    }
    hex += normalized.toString(16).padStart(2, "0");
  }

  return normalizeHexKey(hex);
}

function dedupeNpubs(values) {
  const normalized = Array.isArray(values) ? values.map(normalizeNpub) : [];
  return Array.from(
    normalized.reduce((set, npub) => {
      if (npub) {
        set.add(npub);
      }
      return set;
    }, new Set())
  );
}

function areSetsEqual(first, second) {
  if (first === second) {
    return true;
  }

  const a = first instanceof Set ? first : new Set();
  const b = second instanceof Set ? second : new Set();

  if (a.size !== b.size) {
    return false;
  }

  for (const value of a) {
    if (!b.has(value)) {
      return false;
    }
  }

  return true;
}

function isValidNpub(npub) {
  if (typeof npub !== "string") {
    return false;
  }
  const trimmed = npub.trim();
  if (!trimmed) {
    return false;
  }

  try {
    const decoded = window?.NostrTools?.nip19?.decode(trimmed);
    return decoded?.type === "npub";
  } catch (error) {
    return false;
  }
}

class AccessControl {
  constructor() {
    this.editors = new Set();
    this.whitelist = new Set();
    this.whitelistPubkeys = new Set();
    this.blacklist = new Set();
    this.blacklistPubkeys = new Set();
    // Per-event (per-video) block list (#25): hex event ids hidden everywhere.
    this.eventBlacklist = new Set();
    this.whitelistEnabled = getWhitelistMode();
    this.hasLoaded = false;
    // A relay had the lists, now or on an earlier visit. "Loaded" may mean that none had.
    this.isRead = false;
    this.gaveUpWaiting = false; // Nobody had them in time; bitvid still goes on asking.
    this._reading = null;
    this.lastError = null;
    this._isRefreshing = false;
    this._refreshPromise = Promise.resolve();
    this._hydratedFromCache = false;
    this._whitelistListeners = new Set();
    this._editorListeners = new Set();
    this._blacklistListeners = new Set();
    this._eventBlacklistListeners = new Set();

    this._scheduleHydrateFromCache();
  }

  _scheduleHydrateFromCache() {
    const runHydrate = () => {
      try {
        this._hydrateFromCache();
      } catch (error) {
        userLogger.error("accessControl failed to hydrate from cache", error);
      }
    };

    // Attempt a synchronous hydration so downstream consumers (like
    // bootstrapTrustedSeeds) have immediate access to any cached admin
    // state before they trigger refresh logic. This avoids a race where the
    // async microtask hydration hasn't executed yet when those consumers
    // call into `refresh()` and encounter an empty cache.
    runHydrate();

    if (typeof queueMicrotask === "function") {
      queueMicrotask(runHydrate);
      return;
    }

    Promise.resolve().then(runHydrate);
  }

  _hydrateFromCache() {
    this._hydratedFromCache = false;
    let cachedState = null;
    try {
      cachedState = readCachedAdminState();
    } catch (error) {
      if (error && error.name === "ReferenceError") {
        return;
      }
      throw error;
    }
    if (cachedState) {
      this._applyState(cachedState, { markLoaded: false });
      this._hydratedFromCache = true;
    }
  }

  _rebuildHexSets(
    whitelistValues = [],
    blacklistValues = [],
    toolkitCandidate = null
  ) {
    const whitelistHex = new Set();
    const blacklistHex = new Set();

    const decodeSources = [];
    const addDecodeSource = (candidate) => {
      if (
        candidate &&
        typeof candidate === "object" &&
        candidate.nip19 &&
        typeof candidate.nip19.decode === "function" &&
        !decodeSources.includes(candidate.nip19)
      ) {
        decodeSources.push(candidate.nip19);
      }
    };

    addDecodeSource(toolkitCandidate);

    const scopeTools =
      (typeof window !== "undefined" ? window?.NostrTools : null) ||
      (typeof globalThis !== "undefined" ? globalThis?.NostrTools : null) ||
      null;
    addDecodeSource(scopeTools);

    const decodeNpubToHex = (npub) => {
      const normalized = normalizeNpub(npub);
      if (!normalized) {
        return "";
      }

      for (const nip19 of decodeSources) {
        try {
          const decoded = nip19.decode(normalized);
          if (!decoded || decoded.type !== "npub") {
            continue;
          }
          const data = decoded.data;
          if (typeof data === "string") {
            const normalizedHex = normalizeHexKey(data);
            if (normalizedHex) {
              return normalizedHex;
            }
          } else {
            const converted = bytesToHex(data);
            if (converted) {
              return converted;
            }
          }
        } catch (error) {
          continue;
        }
      }

      return "";
    };

    for (const entry of whitelistValues) {
      const decodedHex = decodeNpubToHex(entry);
      if (decodedHex) {
        whitelistHex.add(decodedHex);
      }
    }

    for (const entry of blacklistValues) {
      const decodedHex = decodeNpubToHex(entry);
      if (decodedHex) {
        blacklistHex.add(decodedHex);
      }
    }

    this.whitelistPubkeys = whitelistHex;
    this.blacklistPubkeys = blacklistHex;
  }

  _applyState(state, options = {}) {
    userLogger.info("[accessControl] _applyState called", { state, options });
    const markLoaded = options.markLoaded !== false;
    const editors = Array.isArray(state?.editors) ? state.editors : [];
    const whitelist = Array.isArray(state?.whitelist) ? state.whitelist : [];
    const blacklist = Array.isArray(state?.blacklist) ? state.blacklist : [];
    const eventBlacklist = Array.isArray(state?.eventBlacklist)
      ? state.eventBlacklist
      : [];

    const previousEditors =
      this.editors instanceof Set ? new Set(this.editors) : new Set();
    const previousWhitelist =
      this.whitelist instanceof Set ? new Set(this.whitelist) : new Set();
    const previousBlacklist =
      this.blacklist instanceof Set ? new Set(this.blacklist) : new Set();
    const previousEventBlacklist =
      this.eventBlacklist instanceof Set ? new Set(this.eventBlacklist) : new Set();

    this.editors = new Set(
      dedupeNpubs([...ADMIN_EDITORS_NPUBS, ...editors])
    );
    const editorsChanged = !areSetsEqual(previousEditors, this.editors);
    const normalizedWhitelist = dedupeNpubs(whitelist);
    this.whitelist = new Set(normalizedWhitelist);
    const whitelistChanged = !areSetsEqual(previousWhitelist, this.whitelist);

    const blacklistDedupe = dedupeNpubs(blacklist);
    const adminGuardSet = new Set([
      normalizeNpub(ADMIN_SUPER_NPUB),
      ...Array.from(this.editors),
    ]);
    const sanitizedBlacklist = blacklistDedupe.filter((npub) => {
      const normalized = normalizeNpub(npub);
      if (!normalized) {
        return false;
      }
      if (adminGuardSet.has(normalized)) {
        return false;
      }
      return true;
    });
    this.blacklist = new Set(sanitizedBlacklist);
    const blacklistChanged = !areSetsEqual(previousBlacklist, this.blacklist);

    this.eventBlacklist = new Set(normalizeEventIdList(eventBlacklist));
    const eventBlacklistChanged = !areSetsEqual(
      previousEventBlacklist,
      this.eventBlacklist,
    );

    const toolkitCandidate =
      (typeof window !== "undefined" ? window?.NostrTools : null) ||
      (typeof globalThis !== "undefined" ? globalThis?.NostrTools : null);
    this._rebuildHexSets(normalizedWhitelist, sanitizedBlacklist, toolkitCandidate);

    try {
      const ensured = ensureNostrTools();
      if (ensured && typeof ensured.then === "function") {
        ensured
          .then((tools) => {
            if (!tools) {
              return;
            }
            this._rebuildHexSets(
              Array.from(this.whitelist),
              Array.from(this.blacklist),
              tools
            );
          })
          .catch(() => {});
      } else if (ensured) {
        this._rebuildHexSets(
          Array.from(this.whitelist),
          Array.from(this.blacklist),
          ensured
        );
      }
    } catch (error) {
      // ignore toolkit errors; we'll attempt to hydrate again on the next refresh
    }

    this.whitelistEnabled = getWhitelistMode();
    this.lastError = null;
    this.isRead ||= state?.read === true;

    if (markLoaded) {
      this.hasLoaded = true;
      this._hydratedFromCache = false;
    }

    if (whitelistChanged) {
      this._emitWhitelistChange(Array.from(this.whitelist));
    }
    if (editorsChanged) {
      this._emitEditorsChange(Array.from(this.editors));
    }
    if (blacklistChanged) {
      this._emitBlacklistChange(Array.from(this.blacklist));
    }
    if (eventBlacklistChanged) {
      this._emitEventBlacklistChange(Array.from(this.eventBlacklist));
    }
  }

  _emitWhitelistChange(whitelistValues) {
    if (!this._whitelistListeners.size) {
      return;
    }

    const snapshot = Array.isArray(whitelistValues)
      ? [...whitelistValues]
      : this.getWhitelist();

    for (const listener of Array.from(this._whitelistListeners)) {
      try {
        listener(snapshot);
      } catch (error) {
        userLogger.error("accessControl whitelist listener failed", error);
      }
    }
  }

  _emitBlacklistChange(blacklistValues) {
    if (!this._blacklistListeners.size) {
      return;
    }

    const snapshot = Array.isArray(blacklistValues)
      ? [...blacklistValues]
      : this.getBlacklist();

    for (const listener of Array.from(this._blacklistListeners)) {
      try {
        listener(snapshot);
      } catch (error) {
        userLogger.error("accessControl blacklist listener failed", error);
      }
    }
  }

  _emitEventBlacklistChange(eventValues) {
    if (!this._eventBlacklistListeners.size) {
      return;
    }

    const snapshot = Array.isArray(eventValues)
      ? [...eventValues]
      : this.getEventBlacklist();

    for (const listener of Array.from(this._eventBlacklistListeners)) {
      try {
        listener(snapshot);
      } catch (error) {
        userLogger.error("accessControl event-blacklist listener failed", error);
      }
    }
  }

  _emitEditorsChange(editorsValues) {
    if (!this._editorListeners.size) {
      return;
    }

    const snapshot = Array.isArray(editorsValues)
      ? [...editorsValues]
      : this.getEditors();

    for (const listener of Array.from(this._editorListeners)) {
      try {
        listener(snapshot);
      } catch (error) {
        userLogger.error("accessControl editors listener failed", error);
      }
    }
  }

  _performRefresh() {
    if (this._isRefreshing) {
      return this._refreshPromise;
    }

    this._isRefreshing = true;

    const operation = (async () => {
      try {
        const state = await loadAdminState();
        if (state.read || !this.isRead) {
          this._applyState(state);
        } else {
          this.hasLoaded = true; // Nobody had them this time; what was read stays.
        }
      } catch (error) {
        this.lastError = error;
        if (!this.hasLoaded && !this._hydratedFromCache) {
          this.editors.clear();
          this.whitelist.clear();
          this.whitelistPubkeys.clear();
          this.blacklist.clear();
          this.blacklistPubkeys.clear();
          this.eventBlacklist.clear();
        }
        throw error;
      } finally {
        this._isRefreshing = false;
      }
    })();

    this._refreshPromise = operation;
    return operation;
  }

  refresh() {
    if (this._isRefreshing) {
      userLogger.info("[accessControl] refresh ignored (already refreshing)");
      return this._refreshPromise;
    }

    userLogger.info("[accessControl] refresh started");
    const operation = this._performRefresh();
    const tracked = operation.catch((error) => {
      userLogger.error("Failed to refresh admin lists:", error);
      throw error;
    });
    this._refreshPromise = tracked;
    return tracked;
  }

  async ensureReady() {
    // If not loaded and not already refreshing, kick off a background refresh.
    // We do NOT await this promise, allowing the application to proceed immediately.
    // Reactive updates (e.g. onBlacklistChange) will handle the UI state when data arrives.
    if (!this.hasLoaded && !this._isRefreshing) {
      this.refresh().catch((error) => {
        userLogger.warn(
          "[accessControl] Background refresh failed:",
          error,
        );
      });
    }

    // Always resolve immediately to prevent blocking application startup.
    return Promise.resolve();
  }

  async waitForReady() {
    if (this.hasLoaded) {
      return;
    }
    return this.refresh();
  }

  whitelistMode() {
    return this.whitelistEnabled;
  }

  // True once we have usable lists to filter with — either a completed refresh
  // or admin state hydrated synchronously from the localStorage cache at
  // construction. Callers use this to avoid blocking the feed on a remote
  // refresh when cached lists already allow accurate canAccess() checks.
  isHydrated() {
    return this.hasLoaded === true || this._hydratedFromCache === true;
  }

  /** On an invite-only site: do we know whom to show? "here", "asking" or "missing". */
  approvedList() {
    if (!this.whitelistMode() || this.isRead || this._hydratedFromCache) {
      return "here";
    }
    return this.gaveUpWaiting ? "missing" : "asking";
  }

  // Asks until a relay that has the lists has answered, also after the first cards.
  // False when every relay has answered and none has them.
  readFromHolder() {
    this._reading ||= this._askHolders().finally(() => (this._reading = null));
    return this._reading;
  }

  async _askHolders() {
    for (let pause = 2000; !this.isRead; pause *= 2) {
      const state = await readHeldAdminState().catch(() => undefined);
      if (this.isRead) {
        break;
      }
      if (state?.read) {
        this._applyState(state);
      } else if (state === null) {
        return false;
      } else {
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
    return true;
  }

  isSuperAdmin(npub) {
    const normalized = normalizeNpub(npub);
    return normalized ? normalized === ADMIN_SUPER_NPUB : false;
  }

  isAdminEditor(npub) {
    const normalized = normalizeNpub(npub);
    if (!normalized) {
      return false;
    }
    if (this.isSuperAdmin(normalized)) {
      return true;
    }
    return this.editors.has(normalized);
  }

  canEditAdminLists(npub) {
    return this.isAdminEditor(npub);
  }

  getWhitelist() {
    return Array.from(this.whitelist);
  }

  // Hex-encoded whitelist pubkeys (resolved from npubs). Used by NIP-71 ingest
  // to scope its relay subscription to authors this instance already allows.
  // Whoever is blocked isn't among them, also when still on the whitelist.
  getWhitelistPubkeys() {
    return Array.from(this.whitelistPubkeys).filter((hex) => !this.isBlacklisted(hex));
  }

  // On the approved list, whatever the site's switch for showing creators says.
  // canAccess() answers "may be shown at all"; this answers "somebody looked".
  isApprovedCreator(pubkey) {
    const hex = normalizeHexKey(pubkey);
    if (!hex || this.isBlacklisted(hex)) {
      return false;
    }
    if (this.whitelistPubkeys.has(hex)) {
      return true;
    }
    try {
      const encode = globalThis?.NostrTools?.nip19?.npubEncode;
      return typeof encode === "function" && this.whitelist.has(normalizeNpub(encode(hex)));
    } catch (error) {
      return false;
    }
  }

  getBlacklist() {
    return Array.from(this.blacklist);
  }

  getEditors() {
    return Array.from(this.editors);
  }

  onWhitelistChange(listener) {
    if (typeof listener !== "function") {
      return () => {};
    }

    this._whitelistListeners.add(listener);

    return () => {
      this._whitelistListeners.delete(listener);
    };
  }

  onEditorsChange(listener) {
    if (typeof listener !== "function") {
      return () => {};
    }

    this._editorListeners.add(listener);

    return () => {
      this._editorListeners.delete(listener);
    };
  }

  onBlacklistChange(listener) {
    if (typeof listener !== "function") {
      return () => {};
    }

    this._blacklistListeners.add(listener);

    return () => {
      this._blacklistListeners.delete(listener);
    };
  }

  // --- Per-event (per-video) admin block list (#25) ---

  getEventBlacklist() {
    return Array.from(this.eventBlacklist);
  }

  isEventBlacklisted(idOrPointer) {
    const id = normalizeEventId(idOrPointer);
    return Boolean(id) && this.eventBlacklist.has(id);
  }

  onEventBlacklistChange(listener) {
    if (typeof listener !== "function") {
      return () => {};
    }
    this._eventBlacklistListeners.add(listener);
    return () => {
      this._eventBlacklistListeners.delete(listener);
    };
  }

  async _persistEventBlacklist(actorNpub, nextIds) {
    if (!this.isSuperAdmin(actorNpub)) {
      return { ok: false, error: "not-counted" };
    }
    try {
      await persistAdminState(actorNpub, { eventBlacklist: nextIds });
      await this.refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.code || "storage-error" };
    }
  }

  async addToEventBlacklist(actorNpub, idOrPointer) {
    if (!this.canEditAdminLists(actorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    const id = normalizeEventId(idOrPointer);
    if (!id) {
      return { ok: false, error: "invalid event id" };
    }
    return this._persistEventBlacklist(
      actorNpub,
      normalizeEventIdList([...this.getEventBlacklist(), id]),
    );
  }

  async removeFromEventBlacklist(actorNpub, idOrPointer) {
    if (!this.canEditAdminLists(actorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    const id = normalizeEventId(idOrPointer);
    if (!id) {
      return { ok: false, error: "invalid event id" };
    }
    return this._persistEventBlacklist(
      actorNpub,
      this.getEventBlacklist().filter((value) => value !== id),
    );
  }

  async addModerator(requestorNpub, moderatorNpub) {
    if (!this.isSuperAdmin(requestorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    if (!isValidNpub(moderatorNpub)) {
      return { ok: false, error: "invalid npub" };
    }

    const normalized = normalizeNpub(moderatorNpub);
    if (!normalized || normalized === ADMIN_SUPER_NPUB) {
      return { ok: false, error: "immutable" };
    }

    const nextEditors = dedupeNpubs([...this.getEditors(), normalized]);

    try {
      await persistAdminState(requestorNpub, { editors: nextEditors });
      await this.refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.code || "storage-error" };
    }
  }

  async removeModerator(requestorNpub, moderatorNpub) {
    if (!this.isSuperAdmin(requestorNpub)) {
      return { ok: false, error: "forbidden" };
    }

    const normalized = normalizeNpub(moderatorNpub);
    if (!normalized || normalized === ADMIN_SUPER_NPUB) {
      return { ok: false, error: "immutable" };
    }
    const nextEditors = this.getEditors().filter((value) => value !== normalized);

    try {
      await persistAdminState(requestorNpub, { editors: nextEditors });
      await this.refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.code || "storage-error" };
    }
  }

  /**
   * One change to the whitelist or the blacklist, made from the newest copies. It
   * is done when the lists, read again, show it.
   *
   * @param {string} actorNpub
   * @param {() => object} plan The new lists in the order they are sent, or `{ error }`.
   * @param {() => boolean} isDone
   * @param {(accepted: string[], code: string) => string} [nameProblem] What to
   *   call it when only some of the lists got through.
   */
  async _changeLists(actorNpub, plan, isDone, nameProblem = (_accepted, code) => code) {
    if (!this.isSuperAdmin(actorNpub)) {
      return { ok: false, error: "not-counted" }; // Only the owner's lists are read.
    }
    try {
      await this.refresh();
      if (!this.isRead && (await readHeldAdminState()) === undefined) {
        return { ok: false, error: "lists-unread" };
      }
      const updates = plan();
      if (updates.error) {
        return { ok: false, error: updates.error };
      }
      try {
        await persistAdminState(actorNpub, updates);
      } catch (error) {
        await this.refresh().catch(() => {});
        const code = error?.code || "storage-error";
        return { ok: false, error: nameProblem(error?.accepted || [], code) };
      }
      await this.refresh();
      return isDone() ? { ok: true } : { ok: false, error: "not-counted" };
    } catch (error) {
      return { ok: false, error: error?.code || "storage-error" };
    }
  }

  _checkListChange(actorNpub, targetNpub) {
    if (!this.canEditAdminLists(actorNpub)) {
      return "forbidden";
    }
    return isValidNpub(targetNpub) ? "" : "invalid npub";
  }

  async addToWhitelist(actorNpub, targetNpub) {
    const problem = this._checkListChange(actorNpub, targetNpub);
    if (problem) {
      return { ok: false, error: problem };
    }
    const target = normalizeNpub(targetNpub);
    return this._changeLists(
      actorNpub,
      () =>
        this.blacklist.has(target)
          ? { error: "blocked" }
          : { whitelist: dedupeNpubs([...this.getWhitelist(), target]) },
      () => this.whitelist.has(target),
    );
  }

  async removeFromWhitelist(actorNpub, targetNpub) {
    if (!this.canEditAdminLists(actorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    const target = normalizeNpub(targetNpub);
    if (!target) {
      return { ok: false, error: "invalid npub" };
    }
    return this._changeLists(
      actorNpub,
      () => ({ whitelist: this.getWhitelist().filter((value) => value !== target) }),
      () => !this.whitelist.has(target),
    );
  }

  /**
   * Blocks an account and takes it off the whitelist, so that undoing the block
   * doesn't approve it again. The block goes first: it holds by itself.
   *
   * @returns {Promise<{ok: boolean, error?: string, wasApproved?: boolean}>}
   */
  async addToBlacklist(actorNpub, targetNpub) {
    const problem = this._checkListChange(actorNpub, targetNpub);
    if (problem) {
      return { ok: false, error: problem };
    }
    const target = normalizeNpub(targetNpub);
    if (target === normalizeNpub(actorNpub)) {
      return { ok: false, error: "self" };
    }
    let wasApproved = false;
    const result = await this._changeLists(
      actorNpub,
      () => {
        if (this.isAdminEditor(target)) {
          return { error: "immutable" };
        }
        wasApproved = this.whitelist.has(target);
        const blacklist = dedupeNpubs([...this.getBlacklist(), target]);
        return wasApproved
          ? { blacklist, whitelist: this.getWhitelist().filter((value) => value !== target) }
          : { blacklist };
      },
      () => this.blacklist.has(target) && !this.whitelist.has(target),
      (accepted, code) => (accepted.includes("blacklist") ? "still-approved" : code),
    );
    return { ...result, wasApproved };
  }

  /** Undoes a block. The account isn't approved afterwards, even if both lists had it. */
  async removeFromBlacklist(actorNpub, targetNpub) {
    if (!this.canEditAdminLists(actorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    const target = normalizeNpub(targetNpub);
    if (!target) {
      return { ok: false, error: "invalid npub" };
    }
    return this._changeLists(
      actorNpub,
      () => {
        const blacklist = this.getBlacklist().filter((value) => value !== target);
        return this.whitelist.has(target)
          ? { whitelist: this.getWhitelist().filter((value) => value !== target), blacklist }
          : { blacklist };
      },
      () => !this.blacklist.has(target) && !this.whitelist.has(target),
      (accepted, code) => (accepted.includes("whitelist") ? "still-blocked" : code),
    );
  }

  setWhitelistMode(actorNpub, enabled) {
    if (!this.isSuperAdmin(actorNpub)) {
      return { ok: false, error: "forbidden" };
    }
    persistWhitelistMode(!!enabled);
    this.whitelistEnabled = !!enabled;
    return { ok: true };
  }

  isBlacklisted(npub) {
    const normalized = normalizeNpub(npub);
    if (!normalized) {
      return false;
    }

    const normalizedHexCandidate = normalizeHexKey(normalized);
    if (normalizedHexCandidate) {
      if (this.blacklistPubkeys.has(normalizedHexCandidate)) {
        return true;
      }
      // A list kept from an earlier visit is read before nip19 is there, so its
      // hex form can still be missing.
      const encode = globalThis.window?.NostrTools?.nip19?.npubEncode;
      if (this.blacklist.size === 0 || typeof encode !== "function") {
        return false;
      }
      try {
        return this.blacklist.has(encode(normalizedHexCandidate));
      } catch {
        return false;
      }
    }

    return this.blacklist.has(normalized);
  }

  canAccess(candidate) {
    let npub = "";
    let hex = "";

    const considerHexCandidate = (value) => {
      const normalizedHex = normalizeHexKey(value);
      if (!normalizedHex) {
        return false;
      }
      hex = normalizedHex;
      return true;
    };

    if (typeof candidate === "string") {
      if (!considerHexCandidate(candidate)) {
        npub = candidate;
      }
    } else if (candidate && typeof candidate === "object") {
      if (typeof candidate.npub === "string") {
        npub = candidate.npub;
      } else if (typeof candidate.pubkey === "string") {
        if (!considerHexCandidate(candidate.pubkey)) {
          try {
            npub = window.NostrTools.nip19.npubEncode(candidate.pubkey);
          } catch (error) {
            npub = candidate.pubkey;
          }
        }
      }
    }

    let normalized = normalizeNpub(npub);

    // Cross-derive the missing representation. `whitelistPubkeys`/`blacklistPubkeys`
    // are hex-keyed while `whitelist`/`blacklist` are npub-keyed; both are built
    // from the same admin lists, but a format mismatch between the caller's input
    // and how a given entry was stored must NOT read as "not allowed". Filling in
    // both forms lets the checks below consult both sets.
    const accessTools =
      (typeof window !== "undefined" ? window?.NostrTools : null) ||
      (typeof globalThis !== "undefined" ? globalThis?.NostrTools : null) ||
      null;
    if (normalized && !hex && typeof accessTools?.nip19?.decode === "function") {
      try {
        const decoded = accessTools.nip19.decode(normalized);
        if (decoded?.type === "npub") {
          hex = normalizeHexKey(
            typeof decoded.data === "string"
              ? decoded.data
              : bytesToHex(decoded.data)
          );
        }
      } catch (error) {
        // ignore — fall back to the npub-only checks
      }
    }
    if (hex && !normalized && typeof accessTools?.nip19?.npubEncode === "function") {
      try {
        normalized = normalizeNpub(accessTools.nip19.npubEncode(hex));
      } catch (error) {
        // ignore — fall back to the hex-only checks
      }
    }

    if (!normalized) {
      if (!hex) {
        return false;
      }

      if (this.isLockdownActive()) {
        return false;
      }

      if (this.blacklistPubkeys.has(hex)) {
        return false;
      }

      if (this.whitelistPubkeys.has(hex)) {
        return true;
      }

      if (this.whitelistEnabled && !this.whitelistPubkeys.has(hex)) {
        return false;
      }

      return true;
    }

    if (this.isAdminEditor(normalized)) {
      return true;
    }

    if (this.isLockdownActive()) {
      return false;
    }

    if (hex) {
      if (this.blacklistPubkeys.has(hex)) {
        return false;
      }
      if (this.whitelistPubkeys.has(hex)) {
        return true;
      }
    }

    if (this.blacklist.has(normalized)) {
      return false;
    }

    if (this.whitelist.has(normalized)) {
      return true;
    }

    if (this.whitelistEnabled && !this.whitelist.has(normalized)) {
      return false;
    }

    return true;
  }

  isLockdownActive() {
    // Bypass lockdown in test mode
    if (typeof window !== "undefined") {
      try {
        const hostname = window.location.hostname;
        const isLocal =
          hostname === "localhost" ||
          hostname === "127.0.0.1" ||
          hostname === "[::1]";
        const params = new URLSearchParams(window.location.search);

        if (
          isLocal &&
          (params.get("__test__") === "1" ||
            localStorage.getItem("__bitvidTestMode__") === "1")
        ) {
          return false;
        }
      } catch (error) {
        // ignore
      }
    }
    return Boolean(isLockdownMode);
  }
}

export const accessControl = new AccessControl();
export default accessControl;
export {
  AccessControl,
  ADMIN_WHITELIST_MODE_STORAGE_KEY,
  normalizeNpub,
  isValidNpub,
};
