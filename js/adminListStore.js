// js/adminListStore.js

import {
  ADMIN_LIST_MODE,
  ADMIN_LIST_NAMESPACE,
  ADMIN_SUPER_NPUB,
  ADMIN_EDITORS_NPUBS,
  ADMIN_COMMUNITY_BLACKLIST_SOURCES,
  ADMIN_COMMUNITY_BLACKLIST_PREFIX,
  isDevMode,
} from "./config.js";
import { SHORT_TIMEOUT_MS } from "./constants.js";
import {
  getRegisteredNostrClient,
  getActiveSigner,
  requestDefaultExtensionPermissions,
} from "./nostrClientRegistry.js";
import { devLogger, userLogger } from "./utils/logger.js";
import {
  buildAdminListEvent,
  ADMIN_LIST_IDENTIFIERS,
  NOTE_TYPES,
} from "./nostrEventSchemas.js";
import { CACHE_POLICIES, STORAGE_TIERS } from "./nostr/cachePolicies.js";
import { sanitizeEventIdList, extractEventIdsFromEvent, buildEventBlacklistEvent } from "./adminEventBlacklistHelpers.js";
import { publishEventToRelay } from "./nostrPublish.js";
import { fetchBatchedReferenceEvents } from "./adminListBatch.js";

const ADMIN_STATE_CACHE_VERSION = 1;
const ADMIN_STATE_CACHE_KEY = `bitvid_admin_state_v${ADMIN_STATE_CACHE_VERSION}`;

function createError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) {
    error.cause = cause;
  }
  return error;
}

function requireNostrClient() {
  const client = getRegisteredNostrClient();
  if (!client) {
    throw createError(
      "nostr-unavailable",
      "Nostr relay pool is not initialized.",
    );
  }
  return client;
}

function normalizeNpub(value) {
  return typeof value === "string" ? value.trim() : "";
}

const HEX_PUBKEY_REGEX = /^[0-9a-f]{64}$/i;

function isHexPubkey(value) {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  return HEX_PUBKEY_REGEX.test(trimmed);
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

const globalScope =
  typeof window !== "undefined"
    ? window
    : typeof globalThis !== "undefined"
    ? globalThis
    : null;

function readNostrToolsFromScope(scope = globalScope) {
  if (!scope || typeof scope !== "object") {
    return null;
  }

  const candidates = [];

  if (scope.__BITVID_CANONICAL_NOSTR_TOOLS__) {
    candidates.push(scope.__BITVID_CANONICAL_NOSTR_TOOLS__);
  }

  if (scope.NostrTools) {
    candidates.push(scope.NostrTools);
  }

  const nestedWindow =
    scope.window && scope.window !== scope && typeof scope.window === "object"
      ? scope.window
      : null;
  if (nestedWindow) {
    if (nestedWindow.__BITVID_CANONICAL_NOSTR_TOOLS__) {
      candidates.push(nestedWindow.__BITVID_CANONICAL_NOSTR_TOOLS__);
    }
    if (nestedWindow.NostrTools) {
      candidates.push(nestedWindow.NostrTools);
    }
  }

  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object") {
      const nip19 = candidate?.nip19;
      if (
        nip19 &&
        typeof nip19 === "object" &&
        (typeof nip19.decode === "function" ||
          typeof nip19.npubEncode === "function")
      ) {
        return candidate;
      }
    }
  }

  return null;
}

let cachedNostrTools = null;
let cachedNip19 = null;

function getNip19Tools() {
  const toolkit = readNostrToolsFromScope();
  if (toolkit && toolkit !== cachedNostrTools) {
    cachedNostrTools = toolkit;
    cachedNip19 =
      toolkit?.nip19 && typeof toolkit.nip19 === "object"
        ? toolkit.nip19
        : cachedNip19;
  } else if (!cachedNostrTools && toolkit) {
    cachedNostrTools = toolkit;
    cachedNip19 =
      toolkit?.nip19 && typeof toolkit.nip19 === "object"
        ? toolkit.nip19
        : cachedNip19;
  }

  return cachedNip19 || null;
}

function canDecodeNpub() {
  const nip19 = getNip19Tools();
  if (nip19 && typeof nip19.decode === "function") {
    return true;
  }

  return !!(
    typeof window !== "undefined" &&
    window?.NostrTools?.nip19 &&
    typeof window.NostrTools.nip19.decode === "function"
  );
}

function isLikelyNpub(value) {
  if (typeof value !== "string") {
    return false;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }

  if (isHexPubkey(trimmed)) {
    return true;
  }

  const nip19 = getNip19Tools();
  const decoder = nip19?.decode;

  if (typeof decoder !== "function") {
    return trimmed.toLowerCase().startsWith("npub");
  }

  try {
    const decoded = decoder(trimmed);
    return decoded?.type === "npub";
  } catch (error) {
    return false;
  }
}

function sanitizeNpubList(values) {
  return dedupeNpubs(values).filter(isLikelyNpub);
}

function sanitizeAdminState(state = {}) {
  const sanitizedEditors = sanitizeNpubList(state.editors || []);
  const sanitizedWhitelist = sanitizeNpubList(state.whitelist || []);

  // Whoever is approved can be blocked all the same; only the admins can't.
  const adminGuardSet = new Set([
    normalizeNpub(ADMIN_SUPER_NPUB),
    ...ADMIN_EDITORS_NPUBS.map(normalizeNpub),
    ...sanitizedEditors.map(normalizeNpub),
  ]);

  const sanitizedBlacklist = sanitizeNpubList(state.blacklist || []).filter(
    (npub) => {
      const normalized = normalizeNpub(npub);
      if (!normalized) {
        return false;
      }
      if (adminGuardSet.has(normalized)) {
        return false;
      }
      return true;
    }
  );

  return {
    editors: sanitizedEditors,
    whitelist: sanitizedWhitelist,
    blacklist: sanitizedBlacklist,
    eventBlacklist: sanitizeEventIdList(state.eventBlacklist || []),
  };
}

function hasAnyEntries(state = {}) {
  return Boolean(
    (Array.isArray(state.editors) && state.editors.length) ||
      (Array.isArray(state.whitelist) && state.whitelist.length) ||
      (Array.isArray(state.blacklist) && state.blacklist.length) ||
      (Array.isArray(state.eventBlacklist) && state.eventBlacklist.length)
  );
}

export const readCachedAdminState = () => {
  const policy = CACHE_POLICIES[NOTE_TYPES.ADMIN_MODERATION_LIST];
  if (policy?.storage !== STORAGE_TIERS.LOCAL_STORAGE) {
    return null;
  }

  if (typeof localStorage === "undefined") {
    return null;
  }

  let raw = null;
  try {
    raw = localStorage.getItem(ADMIN_STATE_CACHE_KEY);
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to read admin state cache:",
      error,
    );
    return null;
  }

  if (raw === null) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);
    const state = sanitizeAdminState(parsed || {});
    // Copies from older versions still hide what they name, but don't count as read.
    state.checked = parsed?.checked === true;
    state.read = state.checked && parsed.read === true;
    state.dates = (state.checked && parsed.dates) || {};
    return state.read || hasAnyEntries(state) ? state : null;
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to parse admin state cache:",
      error,
    );
    return null;
  }
};

export const writeCachedAdminState = (state) => {
  const policy = CACHE_POLICIES[NOTE_TYPES.ADMIN_MODERATION_LIST];
  if (policy?.storage !== STORAGE_TIERS.LOCAL_STORAGE) {
    return;
  }

  if (typeof localStorage === "undefined") {
    return;
  }

  try {
    const sanitized = sanitizeAdminState(state || {});
    const { read = false, checked = false, dates = {} } = state || {};
    localStorage.setItem(ADMIN_STATE_CACHE_KEY, JSON.stringify({ ...sanitized, read, checked, dates }));
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to write admin state cache:",
      error,
    );
  }
};

function ensureNostrReady() {
  const nostrClient = requireNostrClient();

  if (!nostrClient.pool) {
    throw createError(
      "nostr-unavailable",
      "Nostr relay pool is not initialized.",
    );
  }

  const writeRelays =
    Array.isArray(nostrClient.writeRelays) && nostrClient.writeRelays.length
      ? nostrClient.writeRelays
      : [];
  const relays = writeRelays.length
    ? writeRelays
    : Array.isArray(nostrClient.relays)
    ? nostrClient.relays
    : [];

  if (!relays.length) {
    throw createError("nostr-unavailable", "No Nostr relays configured.");
  }

  return relays;
}

function decodeNpubToHex(npub) {
  const trimmed = normalizeNpub(npub);
  if (!trimmed) {
    throw createError("invalid npub", "Empty npub provided.");
  }

  const nip19 = getNip19Tools();
  const decoder = nip19?.decode;

  try {
    if (typeof decoder === "function") {
      const decoded = decoder(trimmed);
      if (decoded?.type !== "npub" || !decoded?.data) {
        throw new Error("Invalid npub format");
      }
      return typeof decoded.data === "string"
        ? decoded.data
        : decoded.data?.pubkey || "";
    }

    const fallback = window?.NostrTools?.nip19?.decode;
    if (typeof fallback === "function") {
      const decoded = fallback(trimmed);
      if (decoded?.type !== "npub" || !decoded?.data) {
        throw new Error("Invalid npub format");
      }
      return typeof decoded.data === "string"
        ? decoded.data
        : decoded.data?.pubkey || "";
    }
  } catch (error) {
    throw createError("invalid npub", "Unable to decode npub.", error);
  }

  throw createError("invalid npub", "Unable to decode npub.");
}

function parseCommunityBlacklistReferences(event) {
  if (!event || !Array.isArray(event.tags)) {
    return [];
  }

  const references = [];
  const seen = new Set();

  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag.length < 2) {
      continue;
    }

    const tagName = typeof tag[0] === "string" ? tag[0] : "";
    if (tagName !== "a") {
      continue;
    }

    const rawValue = typeof tag[1] === "string" ? tag[1].trim() : "";
    if (!rawValue) {
      continue;
    }

    const [kindSegment, authorSegment, ...identifierSegments] = rawValue.split(":");
    if (!identifierSegments.length) {
      continue;
    }

    const kind = Number.parseInt(kindSegment, 10);
    if (!Number.isFinite(kind) || kind !== 30000) {
      continue;
    }

    const dTagValue = identifierSegments.join(":").trim();
    if (!dTagValue) {
      continue;
    }

    if (
      !dTagValue.startsWith(
        `${ADMIN_LIST_NAMESPACE}:${ADMIN_COMMUNITY_BLACKLIST_PREFIX}`
      )
    ) {
      continue;
    }

    const authorCandidate = typeof authorSegment === "string" ? authorSegment.trim() : "";
    if (!authorCandidate) {
      continue;
    }

    let authorHex = "";
    if (isHexPubkey(authorCandidate)) {
      authorHex = authorCandidate.toLowerCase();
    } else if (authorCandidate.toLowerCase().startsWith("npub")) {
      try {
        authorHex = decodeNpubToHex(authorCandidate);
      } catch (error) {
        devLogger.warn(
          `[adminListStore] Failed to decode community curator npub for ${dTagValue}:`,
          error,
        );
        authorHex = "";
      }
    }

    if (!authorHex) {
      continue;
    }

    const key = `${authorHex}::${dTagValue}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    references.push({ authorHex, dTag: dTagValue });
  }

  return references;
}

function encodeHexToNpub(hex) {
  const nip19 = getNip19Tools();
  const encoder = nip19?.npubEncode;

  if (typeof encoder === "function") {
    try {
      return encoder(hex) || "";
    } catch (error) {
      devLogger.warn("Failed to encode hex pubkey to npub:", error);
    }
  }

  try {
    return window?.NostrTools?.nip19?.npubEncode(hex) || "";
  } catch (error) {
    devLogger.warn("Failed to encode hex pubkey to npub:", error);
    return "";
  }
}

function normalizeParticipantTagValue(value) {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }

  const nip19 = getNip19Tools();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("npub")) {
    if (nip19?.decode) {
      try {
        const decoded = nip19.decode(trimmed);
        if (decoded?.type === "npub") {
          return trimmed;
        }
      } catch (error) {
        // Swallow decode errors so we can still fall back to the raw npub string.
      }
    }
    return trimmed;
  }

  if (isHexPubkey(trimmed)) {
    const encoded = encodeHexToNpub(trimmed);
    if (encoded) {
      return encoded;
    }
    return trimmed;
  }

  if (nip19?.decode) {
    try {
      const decoded = nip19.decode(trimmed);
      if (decoded?.type === "npub") {
        return trimmed;
      }
    } catch (error) {
      // Ignore decode failures; values that cannot be interpreted as npubs are dropped.
    }
  }

  return "";
}

function extractNpubsFromEvent(event) {
  if (!event || !Array.isArray(event.tags)) {
    return [];
  }

  const candidates = event.tags
    .filter((tag) => Array.isArray(tag) && tag[0] === "p" && tag[1])
    .map((tag) => tag[1]);

  const npubs = candidates
    .map((value) => normalizeParticipantTagValue(value))
    .filter((npub) => typeof npub === "string" && npub);

  return dedupeNpubs(npubs);
}

async function fetchLatestListEvent(filter, contextLabel = "admin-list") {
  const nostrClient = requireNostrClient();

  if (!nostrClient.pool && nostrClient.initPromise) {
    try {
      await nostrClient.initPromise;
    } catch (error) {
      devLogger.warn(
        `[adminListStore] Awaiting nostrClient init failed during ${contextLabel} fetch:`,
        error,
      );
    }
  }

  const relays = ensureNostrReady();

  const kind = (Array.isArray(filter?.kinds) && filter.kinds.length)
    ? filter.kinds[0]
    : 30000;

  const pubkey = (Array.isArray(filter?.authors) && filter.authors.length)
    ? filter.authors[0]
    : "";

  const dTag = (Array.isArray(filter?.["#d"]) && filter["#d"].length)
    ? filter["#d"][0]
    : "";

  // fetchListIncrementally needs a single kind/pubkey/dTag (admin lists always have them).
  if (!pubkey) {
     devLogger.warn(`[adminListStore] Cannot use incremental fetch for ${contextLabel} without author.`);
  }

  let events = [];
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => {
      reject(createError("timeout", "Request timed out"));
    }, SHORT_TIMEOUT_MS);
  });

  try {
    if (pubkey) {
      events = await Promise.race([
        nostrClient.fetchListIncrementally({
          kind,
          pubkey,
          dTag,
          relayUrls: relays,
          // Full fetch: admin lists are replaceable (relayBatchFetcherReplaceable.test).
          since: 0,
        }),
        timeoutPromise,
      ]);
    } else {
      const normalizedFilter = { kinds: [kind], limit: 50 };
      if (dTag) normalizedFilter["#d"] = [dTag];
      if (filter.authors) normalizedFilter.authors = filter.authors;
      events = await Promise.race([
        nostrClient.pool.list(relays, [normalizedFilter]),
        timeoutPromise,
      ]);
    }
  } catch (error) {
    devLogger.warn(
      `[adminListStore] Fetch failed for ${contextLabel}:`,
      error,
    );
    throw error;
  }

  if (!events || !events.length) {
    return null;
  }

  return events.reduce((latest, event) => {
    if (!latest) {
      return event;
    }
    if (event.created_at === latest.created_at) {
      return event.id > latest.id ? event : latest;
    }
    return event.created_at > latest.created_at ? event : latest;
  }, null);
}

async function loadListEvent(identifier) {
  const filter = { "#d": [`${ADMIN_LIST_NAMESPACE}:${identifier}`] };
  try {
    filter.authors = [decodeNpubToHex(ADMIN_SUPER_NPUB)];
  } catch (error) {
    devLogger.warn(
      `[adminListStore] Failed to decode super admin npub for ${identifier} lookup:`,
      error,
    );
  }
  return [identifier, await fetchLatestListEvent(filter, identifier)];
}

/**
 * The lists out of their events. Each counts by itself: one that no relay had
 * this time, or only an older copy of, stays as this browser kept it. `read`
 * says that a relay had the block list itself, now or earlier: an empty list was
 * read, a missing one wasn't.
 * What an older version kept without checking goes once the block list is read.
 */
function stateFromEvents(events) {
  const isHeld = Boolean(events.get(ADMIN_LIST_IDENTIFIERS.blacklist));
  const copy = readCachedAdminState();
  const kept = copy?.checked || !isHeld ? copy : null;
  const dates = { ...kept?.dates };
  const list = (name, key, extract) => {
    const event = events.get(name);
    if (!event || event.created_at < dates[key]) {
      return kept?.[key] || [];
    }
    dates[key] = event.created_at;
    return extract(event);
  };
  const names = ADMIN_LIST_IDENTIFIERS;
  return {
    ...sanitizeAdminState({
      editors: list(names.editors, "editors", extractNpubsFromEvent),
      whitelist: list(names.whitelist, "whitelist", extractNpubsFromEvent),
      blacklist: list(names.blacklist, "blacklist", extractNpubsFromEvent),
      eventBlacklist: list(names.eventBlacklist, "eventBlacklist", extractEventIdsFromEvent),
    }),
    read: isHeld || kept?.read === true,
    checked: kept?.checked ?? true,
    dates,
  };
}

async function loadNostrState() {
  const { editors, whitelist, blacklist, eventBlacklist } = ADMIN_LIST_IDENTIFIERS;
  const names = [editors, whitelist, blacklist, eventBlacklist];
  return stateFromEvents(new Map(await Promise.all(names.map(loadListEvent))));
}

async function loadCommunityBlacklistEntries() {
  let superAdminHex = "";
  try {
    superAdminHex = decodeNpubToHex(ADMIN_SUPER_NPUB);
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to decode super admin npub for community blacklist lookup:",
      error,
    );
    return [];
  }

  const sourceIdentifier = `${ADMIN_LIST_NAMESPACE}:${ADMIN_COMMUNITY_BLACKLIST_SOURCES}`;

  let sourceEvent = null;
  try {
    sourceEvent = await fetchLatestListEvent(
      { "#d": [sourceIdentifier], authors: [superAdminHex] },
      "community-blacklist-sources",
    );
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to load community blacklist source list:",
      error,
    );
    return [];
  }

  if (!sourceEvent) {
    return [];
  }

  const references = parseCommunityBlacklistReferences(sourceEvent);
  if (!references.length) {
    return [];
  }

  // Batch all curator blacklists into ONE REQ (best-effort; cache carries over on fail).
  try {
    const matched = await fetchBatchedReferenceEvents({
      references,
      listEvents: (args) => requireNostrClient().getSubscriptionManager().list(args),
      relays: ensureNostrReady(),
      timeoutMs: SHORT_TIMEOUT_MS,
    });
    return matched.flatMap((event) => extractNpubsFromEvent(event));
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Batched community blacklist fetch failed:",
      error,
    );
    return [];
  }
}

function buildListEvent(listKey, entries, actorHex) {
  if (listKey === "eventBlacklist") {
    return buildEventBlacklistEvent(actorHex, entries); // `e`-tag list, hex event ids
  }
  const npubs = entries;
  const hexPubkeys = Array.from(
    new Set(npubs.map((npub) => {
      try {
        return decodeNpubToHex(npub);
      } catch (error) {
        devLogger.warn(
        `[adminListStore] Failed to decode npub while publishing ${listKey}:`,
        error
        );
        return "";
      }
    }).filter((hex) => !!hex))
  );

  if (listKey === "whitelist" || listKey === "editors") {
    try {
      const superHex = decodeNpubToHex(ADMIN_SUPER_NPUB);
      if (superHex && !hexPubkeys.includes(superHex)) {
        hexPubkeys.push(superHex);
      }
    } catch (error) {
      devLogger.warn("Failed to ensure super admin presence:", error);
    }
  }

  // Always newer than the copy it replaces, also when two changes share a second.
  const lastDate = readCachedAdminState()?.dates?.[listKey] || 0;
  return buildAdminListEvent(listKey, {
    pubkey: actorHex,
    created_at: Math.max(Math.floor(Date.now() / 1000), lastDate + 1),
    hexPubkeys,
  });
}

function publishListWithFirstAcceptance(pool, relays, event, options = {}) {
  const publishRelay =
    typeof options.publishRelay === "function"
      ? options.publishRelay
      : publishEventToRelay;
  const listKey = typeof options.listKey === "string" ? options.listKey : "";
  const publishOptions =
    options && typeof options.publishOptions === "object"
      ? options.publishOptions
      : undefined;

  const relayPromises = Array.isArray(relays)
    ? relays.map((url) => publishRelay(pool, url, event, publishOptions))
    : [];
  const resultsBuffer = new Array(relayPromises.length);

  const resolveMessage = listKey
    ? `Failed to publish ${listKey} list to any relay.`
    : "Failed to publish admin list to any relay.";

  const normalizeFailureError = (value) => {
    if (value instanceof Error) {
      return value;
    }

    if (value && typeof value === "object") {
      if (value.error instanceof Error) {
        return value.error;
      }

      if (typeof value.error === "string" && value.error.trim()) {
        return new Error(value.error.trim());
      }
    }

    if (typeof value === "string" && value.trim()) {
      return new Error(value.trim());
    }

    if (value && typeof value === "object" && typeof value.reason === "string") {
      const trimmed = value.reason.trim();
      if (trimmed) {
        return new Error(trimmed);
      }
    }

    return new Error("publish failed");
  };

  const normalizeResult = (result, fallbackUrl = "") => {
    if (result && typeof result === "object") {
      const url = typeof result.url === "string" ? result.url : fallbackUrl;
      const success = !!result.success;
      const error = success ? null : normalizeFailureError(result);
      return { url, success, error };
    }

    return {
      url: fallbackUrl,
      success: false,
      error: normalizeFailureError(result),
    };
  };

  const acceptancePromises = relayPromises.map((promise, index) =>
    promise
      .then((result) => {
        const normalized = normalizeResult(
          result,
          Array.isArray(relays) ? relays[index] : "",
        );
        resultsBuffer[index] = normalized;
        if (normalized.success) {
          return normalized;
        }

        throw normalized;
      })
      .catch((reason) => {
        const normalized = normalizeResult(
          reason,
          Array.isArray(relays) ? relays[index] : "",
        );
        if (typeof resultsBuffer[index] === "undefined") {
          resultsBuffer[index] = normalized;
        }
        throw normalized;
      })
  );

  const firstAcceptance = (() => {
    if (!relayPromises.length) {
      return Promise.reject(createError("publish-failed", resolveMessage));
    }

    return Promise.any(acceptancePromises).catch((aggregateError) => {
      const error = createError("publish-failed", resolveMessage, aggregateError);
      throw error;
    });
  })();

  const allResults = Promise.allSettled(relayPromises).then((entries) => {
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const fallbackUrl = Array.isArray(relays) ? relays[index] : "";
      const result =
        entry?.status === "fulfilled"
          ? normalizeResult(entry.value, fallbackUrl)
          : normalizeResult(entry?.reason, fallbackUrl);

      if (typeof resultsBuffer[index] === "undefined") {
        resultsBuffer[index] = result;
      }
    }

    return resultsBuffer;
  });

  return { firstAcceptance, allResults, resultsBuffer };
}

// What a relay took counts here at once, also when the next relay asked still has
// the older copy. Only the owner's lists are the site's.
function keepAccepted(accepted, actorHex) {
  if (accepted.length && actorHex === decodeNpubToHex(ADMIN_SUPER_NPUB)) {
    const events = accepted.map(([listKey, event]) => [ADMIN_LIST_IDENTIFIERS[listKey], event]);
    writeCachedAdminState(stateFromEvents(new Map(events)));
  }
}

async function persistNostrState(actorNpub, updates = {}) {
  const nostrClient = requireNostrClient();

  if (!nostrClient.pool && nostrClient.initPromise) {
    try {
      await nostrClient.initPromise;
    } catch (error) {
      devLogger.warn(
        "[adminListStore] Awaiting nostrClient init failed during persist:",
        error,
      );
    }
  }

  ensureNostrReady();
  // Sign with the ACTIVE signer (extension / nsec / NIP-46), not window.nostr.
  const signer = getActiveSigner() ||
    (await nostrClient.ensureActiveSignerForPubkey?.(nostrClient.pubkey, { toSign: true }));
  if (!signer || typeof signer.signEvent !== "function") {
    throw createError("nostr-signer-missing", "No active signer to update admin lists. Please log in.");
  }
  // Only a NIP-07 extension needs an explicit permission prompt before signing.
  if (signer.type === "extension" || signer.type === "nip07") {
    const permissionResult = await requestDefaultExtensionPermissions();
    if (!permissionResult.ok) {
      throw createError(
        "extension-permission-denied",
        "The NIP-07 extension must allow signing before updating admin lists.",
        permissionResult.error,
      );
    }
  }

  const actorHex = decodeNpubToHex(actorNpub);
  if (!actorHex) {
    throw createError("invalid npub", "Unable to decode the actor npub.");
  }

  const sanitizedUpdates = {};
  const actorNormalized = normalizeNpub(actorNpub);

  if (Array.isArray(updates.editors)) {
    sanitizedUpdates.editors = sanitizeNpubList(updates.editors).filter((npub) => {
      const normalized = normalizeNpub(npub);
      return normalized && normalized !== normalizeNpub(ADMIN_SUPER_NPUB);
    });
  }

  if (Array.isArray(updates.whitelist)) {
    sanitizedUpdates.whitelist = sanitizeNpubList(updates.whitelist);
  }

  if (Array.isArray(updates.blacklist)) {
    const editorGuard = new Set([
      normalizeNpub(ADMIN_SUPER_NPUB),
      ...ADMIN_EDITORS_NPUBS.map(normalizeNpub),
      ...((sanitizedUpdates.editors || []).map(normalizeNpub) || []),
    ]);

    if (actorNormalized) {
      editorGuard.add(actorNormalized);
    }

    sanitizedUpdates.blacklist = sanitizeNpubList(updates.blacklist).filter(
      (npub) => {
        const normalized = normalizeNpub(npub);
        if (!normalized) {
          return false;
        }
        if (editorGuard.has(normalized)) {
          return false;
        }
        return true;
      }
    );
  }

  if (Array.isArray(updates.eventBlacklist)) {
    sanitizedUpdates.eventBlacklist = sanitizeEventIdList(updates.eventBlacklist);
  }
  // In the order given, and all signed before the first is sent: a "no" from the
  // signer changes nothing.
  const listKeys = Object.keys(updates).filter((key) => Array.isArray(sanitizedUpdates[key]));
  const signed = [];
  for (const listKey of listKeys) {
    const event = buildListEvent(listKey, sanitizedUpdates[listKey], actorHex);
    try {
      signed.push([listKey, await signer.signEvent(event)]);
    } catch (error) {
      throw createError("signature-failed", "Failed to sign admin list event.", error);
    }
  }

  const accepted = [];
  for (const [listKey, signedEvent] of signed) {
    const relays = ensureNostrReady();
    const { firstAcceptance, allResults } = publishListWithFirstAcceptance(
      nostrClient.pool,
      relays,
      signedEvent,
      { listKey },
    );

    const logSettledResults = allResults.then((results) => {
      if (isDevMode) {
        results
          .filter((result) => !result?.success)
          .forEach((result) => {
            userLogger.warn(
              `[adminListStore] Publish failed for ${listKey} on ${result.url}:`,
              result.error,
            );
          });
      }

      return results;
    });

    try {
      await firstAcceptance;
    } catch (error) {
      await logSettledResults.catch(() => {});
      keepAccepted(accepted, actorHex);
      error.accepted = accepted.map(([name]) => name);
      throw error;
    }
    accepted.push([listKey, signedEvent]);

    logSettledResults.catch((loggingError) => {
      devLogger.warn(
        `[adminListStore] Failed to summarize publish results for ${listKey}:`,
        loggingError,
      );
    });
  }
  keepAccepted(accepted, actorHex);
}

export async function loadAdminState() {
  if (ADMIN_LIST_MODE !== "nostr" && isDevMode) {
    userLogger.warn(
      `[adminListStore] ADMIN_LIST_MODE "${ADMIN_LIST_MODE}" is deprecated. Defaulting to remote Nostr lists.`
    );
  }

  let mergedState = null;
  let cachedState = null;

  try {
    const nostrState = await loadNostrState();

    mergedState = nostrState;
    try {
      const communityEntries = await loadCommunityBlacklistEntries();
      if (Array.isArray(communityEntries) && communityEntries.length) {
        const baseEditors = Array.isArray(nostrState?.editors)
          ? nostrState.editors
          : [];
        const baseWhitelist = Array.isArray(nostrState?.whitelist)
          ? nostrState.whitelist
          : [];
        const baseBlacklist = Array.isArray(nostrState?.blacklist)
          ? nostrState.blacklist
          : [];

        mergedState = {
          ...nostrState,
          ...sanitizeAdminState({
            editors: baseEditors,
            whitelist: baseWhitelist,
            // Other people's lists hide nobody whom this site has approved.
            blacklist: [
              ...baseBlacklist,
              ...communityEntries.filter((npub) => !baseWhitelist.includes(npub)),
            ],
            eventBlacklist: nostrState?.eventBlacklist || [],
          }),
        };
      }
    } catch (error) {
      devLogger.warn(
        "[adminListStore] Failed to merge community blacklist entries:",
        error,
      );
    }
  } catch (error) {
    devLogger.warn(
      "[adminListStore] Failed to load admin lists from relays:",
      error,
    );

    cachedState = readCachedAdminState();
    if (cachedState) {
      return cachedState;
    }

    throw error;
  }

  // "Nothing" isn't kept, unless a relay said so with an empty list.
  if (mergedState.read || hasAnyEntries(mergedState)) {
    writeCachedAdminState(mergedState);
  }
  return mergedState;
}

/**
 * The admins' lists from a relay that holds them, without waiting for relays that
 * are still connecting. Every relay that is connected is heard first, and the
 * newest copy of each list counts.
 *
 * @returns {Promise<object|null|undefined>} Null when every relay has answered and
 *   none holds them. Undefined when one that didn't answer may still have them.
 */
export async function readHeldAdminState() {
  const client = requireNostrClient();
  const relays = ensureNostrReady();
  const prefix = `${ADMIN_LIST_NAMESPACE}:`;
  const filter = {
    kinds: [30000],
    authors: [decodeNpubToHex(ADMIN_SUPER_NPUB)],
    "#d": [...new Set(Object.values(ADMIN_LIST_IDENTIFIERS))].map((name) => prefix + name),
  };
  const newest = new Map();
  const waitingFor = new Set(relays);
  const isConnected = (url) => client.connectionManager.isRelayConnected(url);
  const ask = async (url) => {
    const events = await client
      .getSubscriptionManager()
      .list({ filters: [filter], relays: [url] })
      .catch(() => []);
    for (const event of events) {
      const name = event?.tags?.find((tag) => tag[0] === "d")?.[1]?.slice(prefix.length);
      const known = newest.get(name);
      if (
        !known ||
        event.created_at > known.created_at ||
        (event.created_at === known.created_at && event.id > known.id)
      ) {
        newest.set(name, event);
      }
    }
    waitingFor.delete(url);
  };
  const isHeld = () => newest.has(ADMIN_LIST_IDENTIFIERS.blacklist);

  await new Promise((resolve) => {
    relays.forEach(async (url) => {
      await ask(url);
      if (!waitingFor.size || (isHeld() && ![...waitingFor].some(isConnected))) {
        resolve();
      }
    });
  });

  if (!isHeld()) {
    return relays.every(isConnected) ? null : undefined;
  }
  if (parseCommunityBlacklistReferences(newest.get(ADMIN_COMMUNITY_BLACKLIST_SOURCES)).length) {
    // They point to other people's lists, which have to be read too.
    return loadAdminState().catch(() => undefined);
  }
  const state = stateFromEvents(newest);
  writeCachedAdminState(state);
  return state;
}

export async function persistAdminState(actorNpub, updates) {
  if (ADMIN_LIST_MODE !== "nostr" && isDevMode) {
    userLogger.warn(
      `[adminListStore] ADMIN_LIST_MODE "${ADMIN_LIST_MODE}" is deprecated. Remote lists are enforced.`
    );
  }

  return persistNostrState(actorNpub, updates);
}

export const __adminListStoreTestHooks = Object.freeze({
  extractNpubsFromEvent,
  normalizeParticipantTagValue,
  publishListWithFirstAcceptance,
});
