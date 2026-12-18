// Loaded separately from the application so a failed counter cannot block playback.
import { FEATURE_USAGE_TOTALS, FEED_TYPES } from "../constants.js";
import { isLockdownMode } from "../config.js";
import { getCurrentVideo } from "../state/appState.js";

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

  if (location.search || !shown(doc.querySelector('#videoList [data-testid="video-card"]'))) return null;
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
  ["https://bitvid.network", "https://bitvid-beta.vercel.app", "https://unstable.bitvid.network"].includes(location.origin) &&
  !window.__bitvidTest__
) {
  await import("../../vendor/bitpulse-usage.js");
  const mount = document.createElement("div");
  const home = document.createElement("div");
  home.className = "fixed bottom-4 left-4 z-50";
  document.body.append(home);
  home.append(mount);

  let surface = "feed";
  const counter = window.BitPulseUsage.install({
    app: "bitvid",
    surface,
    mount,
    eligible: () => publicSurface(document, location, getCurrentVideo()) === surface,
  });

  // Move the same switch into the modal so it stays reachable from its focus trap.
  let observer;
  document.addEventListener("playing", (event) => {
    if (event.target.id !== "modalVideo") return;
    const player = event.target.closest("#playerModal");
    const details = player?.querySelector(".description-panel");
    if (!details || !shown(player)) return;
    observer?.disconnect();
    details.prepend(mount);
    surface = "player";
    counter.setSurface(surface);
    observer = new MutationObserver(() => {
      if (shown(player)) return;
      observer.disconnect();
      home.append(mount);
      surface = "feed";
      counter.setSurface(surface);
    });
    observer.observe(player, { attributes: true, attributeFilter: ["class", "hidden", "aria-hidden"] });
  }, true);
}
