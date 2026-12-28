// js/feedEngine/watchHistoryFeed.js

import { pointerKey, normalizePointerInput } from "../nostr/watchHistory.js";
import { convertEventToVideo } from "../nostr/index.js";
import { DEFAULT_VIDEO_KIND } from "../utils/videoPointer.js";
import watchHistoryService from "../watchHistoryService.js";
import nostrService from "../services/nostrService.js";
import { nostrClient } from "../nostrClientFacade.js";
import {
  isWatchHistoryDebugEnabled,
  logWatchHistoryDebug,
} from "../watchHistoryDebug.js";
import { devLogger } from "../utils/logger.js";
import {
  createBlacklistFilterStage,
  createWatchHistorySuppressionStage,
} from "./stages.js";
import { isPlainObject } from "./utils.js";
import { getProfileCacheEntry, setProfileCacheEntry } from "../state/cache.js";

const WATCH_HISTORY_FEED_LOG_NAMESPACE = "watchHistoryFeed";

function debugInfo(message, details) {
  devLogger.info(`[${WATCH_HISTORY_FEED_LOG_NAMESPACE}] ${message}`, details || "");
}

function debugWarn(message, details) {
  devLogger.warn(`[${WATCH_HISTORY_FEED_LOG_NAMESPACE}] ${message}`, details || "");
}

function normalizeActorCandidate(...values) {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) {
        return trimmed;
      }
    }
  }
  return "";
}

function resolveWatchedAt(...candidates) {
  for (const candidate of candidates) {
    if (!Number.isFinite(candidate)) {
      continue;
    }
    let normalized = Math.floor(Number(candidate));
    if (normalized <= 0) {
      continue;
    }
    if (normalized > 10_000_000_000) {
      normalized = Math.floor(normalized / 1000);
    }
    if (normalized > 0) {
      return normalized;
    }
  }
  return 0;
}

function resolveResumeSeconds(candidate) {
  const candidates = [
    candidate?.resumeSeconds,
    candidate?.resume,
    candidate?.resumeAt,
    candidate?.resumePosition,
    candidate?.resumeTime,
    candidate?.progress?.resume,
    candidate?.progress?.seconds,
    candidate?.progress?.position,
    candidate?.pointer?.resumeSeconds,
    candidate?.pointer?.resume,
    candidate?.pointer?.resumeAt,
  ];

  for (const entry of candidates) {
    if (!Number.isFinite(entry)) {
      continue;
    }
    const normalized = Math.max(0, Math.floor(entry));
    if (normalized > 0) {
      return normalized;
    }
  }
  return null;
}

function resolveCompleted(candidate) {
  const candidates = [
    candidate?.completed,
    candidate?.complete,
    candidate?.progress?.completed,
    candidate?.progress?.complete,
    candidate?.pointer?.completed,
    candidate?.pointer?.complete,
  ];
  return candidates.some((value) => value === true);
}

function normalizeHistoryEntry(raw) {
  const pointer = normalizePointerInput(raw?.pointer || raw);
  if (!pointer) {
    return null;
  }

  const key = pointerKey(pointer);
  if (!key) {
    return null;
  }

  const watchedAt = resolveWatchedAt(
    raw?.watchedAt,
    raw?.timestamp,
    raw?.created_at,
    pointer?.watchedAt,
    raw?.metadata?.watchedAt,
    pointer?.metadata?.watchedAt,
  );

  const resumeAt = (() => {
    const fromPointer = Number.isFinite(pointer?.resumeAt)
      ? Math.max(0, Math.floor(pointer.resumeAt))
      : Number.isFinite(pointer?.metadata?.resumeAt)
      ? Math.max(0, Math.floor(pointer.metadata.resumeAt))
      : null;
    if (fromPointer !== null) {
      return fromPointer;
    }
    return resolveResumeSeconds(raw);
  })();

  const completed =
    pointer?.completed === true ||
    pointer?.metadata?.completed === true ||
    resolveCompleted(raw);

  const pointerVideo =
    (pointer?.video && isPlainObject(pointer.video) ? pointer.video : null) ||
    (pointer?.metadata?.video && isPlainObject(pointer.metadata.video)
      ? pointer.metadata.video
      : null);

  const pointerProfile =
    (pointer?.profile && isPlainObject(pointer.profile) ? pointer.profile : null) ||
    (pointer?.metadata?.profile && isPlainObject(pointer.metadata.profile)
      ? pointer.metadata.profile
      : null);

  return {
    pointer,
    pointerKey: key,
    watchedAt,
    video:
      isPlainObject(raw?.video) && raw.video
        ? raw.video
        : pointerVideo,
    metadata: {
      source: "watch-history",
      pointerKey: key,
      watchedAt,
      resumeAt,
      completed,
      session: raw?.session === true || pointer.session === true,
      video: pointerVideo,
      profile: pointerProfile,
    },
  };
}

function createWatchHistorySource({ service = watchHistoryService } = {}) {
  return async function watchHistorySource(context = {}) {
    const actor = normalizeActorCandidate(
      context?.runtime?.watchHistory?.actor,
      context?.config?.actor,
      context?.runtime?.actor,
    );

    const forceRefresh =
      context?.runtime?.watchHistory?.forceRefresh === true ||
      context?.runtime?.forceRefresh === true;

    if (!service || typeof service.loadLatest !== "function") {
      return [];
    }

    let items = [];
    try {
      items = await Promise.resolve(
        service.loadLatest(actor || undefined, { forceRefresh })
      );
    } catch (error) {
      context?.log?.("[watch-history-feed] Failed to load history", error);
      items = [];
    }

    const results = [];
    for (const raw of Array.isArray(items) ? items : []) {
      const normalized = normalizeHistoryEntry(raw);
      if (normalized) {
        results.push(normalized);
      }
    }

    results.sort((a, b) => {
      const watchedA = a?.watchedAt || 0;
      const watchedB = b?.watchedAt || 0;
      if (watchedA !== watchedB) {
        return watchedB - watchedA;
      }
      const createdA = Number.isFinite(a?.video?.created_at)
        ? a.video.created_at
        : 0;
      const createdB = Number.isFinite(b?.video?.created_at)
        ? b.video.created_at
        : 0;
      if (createdA !== createdB) {
        return createdB - createdA;
      }
      return a.pointerKey.localeCompare(b.pointerKey);
    });

    return results;
  };
}

function normalizeAddressKey(address) {
  if (typeof address !== "string") return "";
  const parts = address.split(":");
  if (parts.length < 3) return address;
  const kind = parts[0];
  const pubkey = parts[1].toLowerCase();
  const dTag = parts.slice(2).join(":"); // Preserve d-tag case
  return `${kind}:${pubkey}:${dTag}`;
}

function resolveEventAddress(event) {
  if (!event || typeof event !== "object") {
    return "";
  }
  // Converted video objects (convertEventToVideo) carry tags/pubkey but NOT a
  // `kind` field — only raw relay events do. Watch-history pointers are always
  // video-kind addresses, so default to the video kind when it's absent.
  // Without this, the cache-by-address scan produced "" for every cached video
  // and never matched, forcing a relay round-trip that left freshly-watched
  // videos (already sitting in allEvents) showing "Unknown".
  const rawKind = Number(event.kind);
  const kind = Number.isFinite(rawKind) ? rawKind : DEFAULT_VIDEO_KIND;
  const pubkey = typeof event.pubkey === "string" ? event.pubkey.toLowerCase() : "";
  if (!pubkey) {
    return "";
  }
  const dTag = event.tags?.find((t) => t[0] === "d" && t[1]);
  if (dTag) {
    return `${kind}:${pubkey}:${dTag[1]}`;
  }
  return "";
}

function checkLocalCacheForVideo(pointer) {
  if (!pointer || typeof pointer !== "object" || !nostrClient?.allEvents) {
    return null;
  }

  if (pointer.type === "e" && pointer.value) {
    const cached = nostrClient.allEvents.get(pointer.value);
    if (cached) {
      return cached;
    }
  }

  // Address lookup requires scanning if not using 'e'
  // We handle this in batch inside the hydration stage to avoid repeated scanning
  return null;
}

export function createWatchHistoryHydrationStage() {
  return async function watchHistoryHydrationStage(items = [], context = {}) {
    debugInfo(`Starting hydration stage for ${items.length} items.`);
    const missing = [];
    const missingAddresses = [];
    const idMap = new Map();

    const itemsToHydrate = items.filter(item => !item.video && item.pointer);
    debugInfo(`Items needing hydration: ${itemsToHydrate.length}`);
    let addressScanNeeded = false;

    // First pass: try to resolve from cache for IDs, and collect addresses
    for (const item of itemsToHydrate) {
      const pointer = item.pointer;

      if (pointer?.type === "e" && pointer.value) {
        const cached = checkLocalCacheForVideo(pointer);
        if (cached) {
          item.video = cached;
          if (item.metadata) item.metadata.video = cached;
          continue;
        }

        missing.push(pointer.value);
        if (!idMap.has(pointer.value)) {
          idMap.set(pointer.value, []);
        }
        idMap.get(pointer.value).push(item);
      } else if (pointer?.type === "a" && pointer.value) {
        addressScanNeeded = true;
        // Don't add to missingAddresses yet, check cache first
      }
    }

    // Second pass: Scan cache for addresses if needed
    if (addressScanNeeded && nostrClient?.allEvents) {
      // Create a temporary index of cached videos by address
      // Only iterate once
      const cacheByAddress = new Map();
      for (const video of nostrClient.allEvents.values()) {
        const address = resolveEventAddress(video);
        if (address) {
          cacheByAddress.set(normalizeAddressKey(address), video);
        }
      }

      for (const item of itemsToHydrate) {
        const pointer = item.pointer;
        if (pointer?.type === "a" && pointer.value) {
          const key = normalizeAddressKey(pointer.value);
          const cached = cacheByAddress.get(key);
          if (cached) {
            item.video = cached;
            if (item.metadata) item.metadata.video = cached;
            continue;
          }

          missingAddresses.push(pointer.value);
          if (!idMap.has(key)) {
            idMap.set(key, []);
          }
          idMap.get(key).push(item);
        }
      }
    }

    if (!missing.length && !missingAddresses.length) {
      debugInfo("No missing items to fetch from relays.");
      return items;
    }

    const uniqueIds = Array.from(new Set(missing));
    const uniqueAddresses = Array.from(new Set(missingAddresses));

    debugInfo(`Fetching from relays. Missing IDs: ${uniqueIds.length}, Missing Addresses: ${uniqueAddresses.length}`);

    const readRelays =
      Array.isArray(nostrClient?.readRelays) && nostrClient.readRelays.length
        ? nostrClient.readRelays
        : null;

    const fallbackRelays =
      Array.isArray(nostrClient?.relays) && nostrClient.relays.length
        ? nostrClient.relays
        : null;

    const baseRelays = readRelays || fallbackRelays || [];
    const relayHints = new Set();

    for (const item of itemsToHydrate) {
      if (item.pointer && typeof item.pointer.relay === "string") {
        const hint = item.pointer.relay.trim();
        if (hint) {
          relayHints.add(hint);
        }
      }
    }

    const mergedRelays = Array.from(new Set([...baseRelays, ...relayHints]));

    debugInfo("Selected relays for hydration:", mergedRelays);

    if (!mergedRelays.length || !nostrClient?.pool) {
      debugWarn("Aborting hydration: No relays or pool available.");
      return items;
    }

    const filters = [];
    if (uniqueIds.length) {
      filters.push({ ids: uniqueIds });
    }

    if (uniqueAddresses.length) {
      const addressFilters = new Map();
      for (const address of uniqueAddresses) {
        const parts = address.split(":");
        if (parts.length < 3) continue;
        const kind = Number(parts[0]);
        const pubkey = parts[1];
        const normalizedPubkey = pubkey.toLowerCase();
        const dTag = parts.slice(2).join(":");

        const key = `${kind}:${normalizedPubkey}`;
        if (!addressFilters.has(key)) {
          addressFilters.set(key, { kinds: [kind], authors: [normalizedPubkey], "#d": [] });
        }
        addressFilters.get(key)["#d"].push(dTag);
      }

      for (const filter of addressFilters.values()) {
        filters.push(filter);
      }
    }

    debugInfo("Generated filters:", JSON.stringify(filters));

    try {
      const events = await nostrClient.pool.list(mergedRelays, filters);
      debugInfo(`Hydration fetch returned ${events.length} events.`);

      let matchCount = 0;
      for (const event of events) {
        if (!event) {
          continue;
        }
        try {
          const video = convertEventToVideo(event);
          if (video && !video.invalid && !video.deleted && !nostrClient.isOlderThanTombstone?.(video)) {
            // Match by ID
            if (event.id) {
              const targets = idMap.get(event.id);
              if (targets) {
                for (const target of targets) {
                  target.video = video;
                  if (target.metadata) {
                    target.metadata.video = video;
                  }
                  matchCount++;
                }
              }
            }

            // Match by Address
            const address = resolveEventAddress(event);
            if (address) {
              const key = normalizeAddressKey(address);
              const targets = idMap.get(key);
              if (targets) {
                for (const target of targets) {
                  target.video = video;
                  if (target.metadata) {
                    target.metadata.video = video;
                  }
                  matchCount++;
                }
              }
            }
          }
        } catch (err) {
          debugWarn(`[watchHistoryFeed] Failed to convert event ${event.id}:`, err);
        }
      }
      debugInfo(`Hydrated ${matchCount} items from fetched events.`);
    } catch (error) {
      debugWarn("[watchHistoryFeed] Hydration fetch failed:", error);
    }

    return items;
  };
}

function createWatchHistoryProfileHydrationStage() {
  return async function watchHistoryProfileHydrationStage(items = [], context = {}) {
    const missing = new Set();
    const itemsToHydrate = [];

    // First pass: check cache for profiles
    for (const item of items) {
      const pubkey =
        item.video?.pubkey ||
        item.metadata?.video?.pubkey ||
        item.metadata?.profile?.pubkey; // In case profile stub exists but no details

      if (!pubkey || typeof pubkey !== "string") {
        continue;
      }

      const normalizedPubkey = pubkey.toLowerCase();
      const cacheEntry = getProfileCacheEntry(normalizedPubkey);

      if (cacheEntry && cacheEntry.profile) {
        if (!item.metadata) item.metadata = {};
        item.metadata.profile = cacheEntry.profile;
      } else {
        missing.add(normalizedPubkey);
        itemsToHydrate.push({ item, pubkey: normalizedPubkey });
      }
    }

    if (missing.size === 0) {
      return items;
    }

    const missingPubkeys = Array.from(missing);
    debugInfo(`Fetching profiles for ${missingPubkeys.length} authors.`);

    const readRelays =
      Array.isArray(nostrClient?.readRelays) && nostrClient.readRelays.length
        ? nostrClient.readRelays
        : null;

    const fallbackRelays =
      Array.isArray(nostrClient?.relays) && nostrClient.relays.length
        ? nostrClient.relays
        : null;

    const relays = readRelays || fallbackRelays || [];

    if (!relays.length || !nostrClient?.pool) {
      debugWarn("Aborting profile hydration: No relays or pool available.");
      return items;
    }

    try {
      const filter = { kinds: [0], authors: missingPubkeys };
      const events = await nostrClient.pool.list(relays, [filter]);

      // Process fetched events: update cache and items
      const fetchedProfiles = new Map();

      // Sort by created_at to use newest profile
      events.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));

      for (const event of events) {
        if (!event || !event.content || fetchedProfiles.has(event.pubkey)) {
          continue;
        }

        try {
          const data = JSON.parse(event.content);
          const profile = {
            name: data.display_name || data.name || "Unknown",
            picture: data.picture || "assets/svg/default-profile.svg",
            pubkey: event.pubkey,
          };

          // Update cache
          setProfileCacheEntry(event.pubkey, profile, { persist: true });
          fetchedProfiles.set(event.pubkey, profile);
        } catch (err) {
          debugWarn(`Failed to parse profile for ${event.pubkey}:`, err);
        }
      }

      // Apply fetched profiles to items
      for (const { item, pubkey } of itemsToHydrate) {
        const profile = fetchedProfiles.get(pubkey);
        if (profile) {
          if (!item.metadata) item.metadata = {};
          item.metadata.profile = profile;
        }
      }

      debugInfo(`Hydrated ${fetchedProfiles.size} profiles.`);
    } catch (error) {
      debugWarn("[watchHistoryFeed] Profile hydration failed:", error);
    }

    return items;
  };
}

function createWatchHistoryHydratorStage({ service = watchHistoryService } = {}) {
  return async function watchHistoryHydratorStage(items = [], context = {}) {
    const results = [];

    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== "object") {
        continue;
      }

      const pointerKeyValue =
        typeof item.pointerKey === "string" && item.pointerKey
          ? item.pointerKey
          : pointerKey(item.pointer);

      const watchedAtValue = Number.isFinite(item?.watchedAt)
        ? Math.max(0, Math.floor(Number(item.watchedAt)))
        : Number.isFinite(item?.metadata?.watchedAt)
        ? Math.max(0, Math.floor(Number(item.metadata.watchedAt)))
        : 0;

      const metadata = {
        ...(isPlainObject(item.metadata) ? item.metadata : {}),
        pointerKey: pointerKeyValue,
        watchedAt: watchedAtValue || null,
        resumeAt: item.metadata?.resumeAt ?? null,
        completed: item.metadata?.completed ?? false,
        session: item.metadata?.session === true,
      };

      const nextItem = {
        ...item,
        pointerKey: pointerKeyValue,
        watchedAt: watchedAtValue,
        metadata,
      };
      results.push(nextItem);
    }

    return results;
  };
}

function createWatchHistorySorter() {
  return function watchHistorySorter(items = []) {
    if (!Array.isArray(items)) {
      return [];
    }
    const copy = [...items];
    copy.sort((a, b) => {
      const watchedA = a?.watchedAt || 0;
      const watchedB = b?.watchedAt || 0;
      if (watchedA !== watchedB) {
        return watchedB - watchedA;
      }
      const createdA = Number.isFinite(a?.video?.created_at)
        ? a.video.created_at
        : 0;
      const createdB = Number.isFinite(b?.video?.created_at)
        ? b.video.created_at
        : 0;
      if (createdA !== createdB) {
        return createdB - createdA;
      }
      const aKey = typeof a?.pointerKey === "string" ? a.pointerKey : "";
      const bKey = typeof b?.pointerKey === "string" ? b.pointerKey : "";
      return aKey.localeCompare(bKey);
    });
    return copy;
  };
}

export function createWatchHistoryFeedDefinition({
  service = watchHistoryService,
  nostr = nostrService,
  shouldIncludeVideo,
} = {}) {
  const blacklistStage = createBlacklistFilterStage({
    shouldIncludeVideo:
      typeof shouldIncludeVideo === "function"
        ? shouldIncludeVideo
        : (video, options) =>
            (nostr?.shouldIncludeVideo
              ? nostr.shouldIncludeVideo(video, options)
              : true),
  });

  return {
    source: createWatchHistorySource({ service }),
    stages: [
      createWatchHistoryHydratorStage({ service }),
      createWatchHistoryHydrationStage(),
      createWatchHistoryProfileHydrationStage(),
      blacklistStage,
      createWatchHistorySuppressionStage(),
    ],
    sorter: createWatchHistorySorter(),
    defaultConfig: {
      actorFilters: [],
    },
  };
}

export function registerWatchHistoryFeed(engine, options = {}) {
  if (!engine || typeof engine.registerFeed !== "function") {
    return null;
  }

  // Check if already registered to avoid "already registered" throw from
  // the engine when bootstrap and lazy registration race.
  if (typeof engine.getFeedDefinition === "function") {
    const existing = engine.getFeedDefinition("watch-history");
    if (existing) {
      return existing;
    }
  }

  const definition = createWatchHistoryFeedDefinition(options);
  try {
    return engine.registerFeed("watch-history", definition);
  } catch (error) {
    // Handle race condition where another call registered between our
    // check and the registration attempt.
    if (typeof engine.getFeedDefinition === "function") {
      const raceWinner = engine.getFeedDefinition("watch-history");
      if (raceWinner) {
        return raceWinner;
      }
    }
    throw error;
  }
}
