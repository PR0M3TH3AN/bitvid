// js/nostr/sendDeletion.js
//
// Each relay has to take a deletion itself, so each is asked for its own answer.
// The ones that don't answer are kept on this device and tried again: while the
// page is open, and when it is opened next. What is kept is signed and public.

import { publishEventToRelay } from "../nostrPublish.js";
import { askEveryRelay } from "./askEveryRelay.js";
import { isDeletedEntry } from "./deletions.js";

const KEPT = "bitvid:deletionsWaiting:v1";
const ANSWER_MS = 6000;
const AGAIN_AFTER_MS = [15_000, 60_000, 300_000, 900_000];
const NO_ANSWER = /tim(?:eout|ed out)/i;
const KEEP_FOR_S = 30 * 86400;

const readKept = () => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) || "[]");
    const oldest = Date.now() / 1000 - KEEP_FOR_S;
    return Array.isArray(kept) ? kept.filter((entry) => entry?.url && entry.since > oldest) : [];
  } catch (error) {
    return [];
  }
};
const writeKept = (kept) => {
  try {
    if (kept.length) {
      localStorage.setItem(KEPT, JSON.stringify(kept));
    } else {
      localStorage.removeItem(KEPT);
    }
  } catch (error) {
    // Then it is tried again only by hand.
  }
};
const videoOf = ({ ids }) => [...ids].sort().join();
const nameOf = (entry) => `${entry.url} ${videoOf(entry)}`;

/** What a relay may still give out of the video: also a version not known here. */
function questionFor(events, ids) {
  const { pubkey } = events[0];
  const start = `30078:${pubkey}:`;
  const names = events.flatMap(({ kind, tags }) =>
    tags.flatMap(([name, value = ""]) => {
      if (kind === 30078) {
        return name === "d" ? [value] : [];
      }
      return name === "a" && value.startsWith(start) ? [value.slice(start.length)] : [];
    }),
  );
  const until = Math.max(...events.map((event) => event.created_at));
  const filters = [{ ids }];
  if (names.length) {
    filters.push({ kinds: [30078], authors: [pubkey], "#d": [...new Set(names)], until });
  }
  return filters;
}

/**
 * `state` is what stands there now: "gone", "refused" (it still gives the video
 * out) or "waiting" (no answer). `isTaken`: the relay has taken the deletion.
 */
async function sendTo(pool, { url, events, ids }) {
  const sent = await Promise.all(
    events.map(async (event) => {
      const { success, error, optimistic } = await publishEventToRelay(pool, url, event, { timeoutMs: ANSWER_MS });
      return { event, isTaken: success && !optimistic, isSilent: !success && NO_ANSWER.test(error?.message || error) };
    }),
  );
  const entries = sent.filter(({ event }) => isDeletedEntry(event));
  if (entries.length ? entries.every(({ isTaken }) => isTaken) : sent.every(({ isTaken }) => isTaken)) {
    return { state: "gone", isTaken: true };
  }
  if (sent.every(({ isSilent }) => isSilent)) {
    return { state: "waiting", isTaken: false };
  }
  // Refused. What counts is whether it still gives the video out.
  const [answer] = await askEveryRelay(pool, [url], questionFor(events, ids), { timeoutMs: ANSWER_MS });
  if (!answer?.answered) {
    return { state: "waiting", isTaken: false };
  }
  const isStillThere = answer.events.some((event) => !isDeletedEntry(event));
  const holdsOurs = answer.events.some(({ id }) => entries.some(({ event }) => event.id === id));
  return { state: isStillThere ? "refused" : "gone", isTaken: !isStillThere && holdsOurs };
}

/**
 * @returns {Promise<Array<{url: string, state: "gone"|"refused"|"waiting", isTaken: boolean}>>}
 */
export async function sendDeletion({ pool, relays, events, ids }) {
  if (!events.length || !ids.length) {
    return [];
  }
  const since = Math.floor(Date.now() / 1000);
  const places = await Promise.all(
    relays.map(async (url) => ({ url, ...(await sendTo(pool, { url, events, ids })) })),
  );
  const placesThat = (wanted) => places.filter(({ state }) => state === wanted).map(({ url }) => url);
  const refused = placesThat("refused");
  const waiting = placesThat("waiting").map((url) => ({ url, events, ids, since, refused }));
  const names = new Set(waiting.map(nameOf));
  writeKept([...readKept().filter((entry) => !names.has(nameOf(entry))), ...waiting]);
  return places;
}

/**
 * Tries the silent ones again, by itself.
 * @param {() => Promise<object>} getPool
 * @param {(answer: { refused: string[], pubkey: string }) => void} onAnswer
 *   Called when a video's last missing place has answered: which ones refused,
 *   also before, and whose video it is.
 */
export function keepSendingDeletions(getPool, onAnswer) {
  let round = 0;
  let timer = null;
  let isRunning = false;

  const next = () => {
    clearTimeout(timer);
    timer = setTimeout(run, AGAIN_AFTER_MS[Math.min(round++, AGAIN_AFTER_MS.length - 1)]);
    timer?.unref?.(); // Node only: doesn't keep a process alive.
  };
  const run = async () => {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      const pool = readKept().length ? await getPool() : null;
      for (const entry of pool ? readKept() : []) {
        const { state } = await sendTo(pool, entry);
        if (state === "waiting") {
          continue;
        }
        // The refusals are kept with the places that are still missing.
        const kept = readKept();
        const before = kept.find((other) => nameOf(other) === nameOf(entry))?.refused || [];
        const refused = [...new Set([...before, ...(state === "refused" ? [entry.url] : [])])];
        const left = kept
          .filter((other) => nameOf(other) !== nameOf(entry))
          .map((other) => (videoOf(other) === videoOf(entry) ? { ...other, refused } : other));
        writeKept(left);
        if (!left.some((other) => videoOf(other) === videoOf(entry))) {
          onAnswer({ refused, pubkey: entry.events[0].pubkey });
        }
      }
    } catch (error) {
      // The next round comes anyway.
    } finally {
      isRunning = false;
      if (readKept().length) {
        next();
      }
    }
  };

  const soon = () => {
    round = 0;
    next();
  };
  soon();
  globalThis.addEventListener?.("online", soon);
  return {
    soon,
    stop() {
      clearTimeout(timer);
      globalThis.removeEventListener?.("online", soon);
    },
  };
}
