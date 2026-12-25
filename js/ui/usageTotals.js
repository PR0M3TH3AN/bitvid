// Loaded separately from the application so a failed counter cannot block playback.
import { FEATURE_USAGE_TOTALS, FEED_TYPES } from "../constants.js";
import { isLockdownMode } from "../config.js";
import { getCurrentVideo } from "../state/appState.js";
import { createUsageNotice } from "./usageNotice.js";

// The addresses the counting script knows as bitvid's own.
export const COUNTING_ORIGINS = [
  "https://bitvid.network",
  "https://beta.bitvid.network",
  "https://bitvid-beta.vercel.app",
  "https://unstable.bitvid.network",
];

const feeds = new Map([
  [FEED_TYPES.RECENT, "recentInfoTrigger"],
  [FEED_TYPES.TRENDING, "trendingInfoTrigger"],
  [FEED_TYPES.MOST_ZAPPED, "mostZappedInfoTrigger"],
  [FEED_TYPES.EXPLORE, "exploreInfoTrigger"],
]);
const shown = (el) => !!el && !el.closest('[hidden], .hidden, [aria-hidden="true"], [inert]');

export function publicSurface(doc, location, video) {
  if (!["/", "/index.html"].includes(location.pathname)) return null;
  if (doc.querySelector("input:focus, textarea:focus, [contenteditable]:focus")) return null;
  const player = doc.getElementById("playerModal");
  for (const dialog of doc.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')) {
    if (dialog !== player && shown(dialog)) return null;
  }

  if (shown(player)) {
    const media = player.querySelector("#modalVideo");
    if (
      location.hash || !/^\?v=nevent1[a-z0-9]+$/.test(location.search) ||
      !shown(media) || media.paused || media.seeking || media.ended ||
      media.readyState < 3 || !video?.id || video.mode !== "live" ||
      video.isPrivate !== false || video.deleted || video.isForKids || video.isNsfw
    ) return null;
    return "player";
  }

  // Any card will do: the first ones may stay hidden until their video answers.
  const cards = [...doc.querySelectorAll('#videoList [data-testid="video-card"]')];
  if (location.search || !cards.some(shown)) return null;
  for (const [name, heading] of feeds) {
    if ((!location.hash || location.hash === "#view=" + name) && shown(doc.getElementById(heading))) {
      return "feed";
    }
  }
  return null;
}

if (
  typeof window !== "undefined" && FEATURE_USAGE_TOTALS && !isLockdownMode &&
  window === window.top &&
  COUNTING_ORIGINS.includes(location.origin) &&
  !window.__bitvidTest__
) {
  await import("../../vendor/bitpulse-usage.js");
  // A cached legacy client would add page controls. Only run the settings-aware client.
  if (typeof window.BitPulseUsage?.bind === "function") startUsage(window.BitPulseUsage);
}

export function startUsage(client) {
  const surfaceNow = () => publicSurface(document, location, getCurrentVideo());
  let counter;
  const notice = createUsageNotice({
    enabled: () => counter?.enabled() === true,
    turnOff: () => counter?.setEnabled(false),
    surface: surfaceNow,
    listOpen: () =>
      !location.search && (!location.hash || feeds.has(location.hash.replace("#view=", ""))),
  });

  customElements.define("bitvid-usage-preference", class extends HTMLElement {
    connectedCallback() {
      if (!this.closest("#profilePaneSafety, #docsContent")) return;
      const label = document.createElement("label");
      label.className = "inline-flex items-center gap-2 text-sm font-medium text-text";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "checkbox";
      label.append(input, "Share anonymous usage totals");
      const description = document.createElement("p");
      description.className = "text-xs text-muted";
      description.textContent = "Count public feed and player views after 10 and 30 visible seconds. This preference applies to this site in this browser. No account or video IDs are sent. Only daily totals are saved, by BitPulse, our own counter. Cloudflare handles the connection, including your IP.";
      // Filled, shown and hidden by the script, when the browser asks sites not to count.
      const note = document.createElement("p");
      note.className = "text-xs text-muted";
      note.hidden = true;
      this.replaceChildren(label, description, note);
      this.unbind = client.bind(input, { app: "bitvid", note });
      // After the script's own listener, which has saved the press by then.
      input.addEventListener("change", () => {
        if (input.checked) notice.toldBesideSwitch();
      });
    }

    disconnectedCallback() {
      this.unbind?.();
    }
  });

  let surface = "feed";
  counter = client.install({
    app: "bitvid",
    surface,
    eligible: () => notice.told() && surfaceNow() === surface,
  });
  notice.start();

  // Switch eligibility with playback without adding anything to the player.
  let observer;
  document.addEventListener("playing", (event) => {
    if (event.target.id !== "modalVideo") return;
    const player = event.target.closest("#playerModal");
    if (!shown(player)) return;
    observer?.disconnect();
    surface = "player";
    counter.setSurface(surface);
    observer = new MutationObserver(() => {
      if (shown(player)) return;
      observer.disconnect();
      surface = "feed";
      counter.setSurface(surface);
    });
    observer.observe(player, { attributes: true, attributeFilter: ["class", "hidden", "aria-hidden"] });
  }, true);
}
