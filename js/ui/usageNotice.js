// The line that says once, in sight, that bitvid counts. Until it has been in
// view for five seconds, or was answered, nothing is counted.

export const USAGE_NOTICE_KEY = "bitvid:usage-notice:shown";
export const USAGE_NOTICE_TEXT =
  "bitvid counts how often its public video lists and its player are watched. Only daily totals are saved, never your account or which video.";

const IN_VIEW_MS = 5000;
const TICK_MS = 500;

/** True when all of it is on the screen of a page somebody is looking at. */
function inView(element) {
  if (document.visibilityState !== "visible") return false;
  const box = element.getBoundingClientRect();
  return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
}

/**
 * @param {object} options
 * @param {() => boolean} options.enabled Whether counting is on for this visitor.
 * @param {() => void} options.turnOff Switches counting off.
 * @param {() => ("feed"|"player"|null)} options.surface What would be counted now.
 */
export function createUsageNotice({ enabled, turnOff, surface }) {
  let told = false;
  try {
    told = window.localStorage.getItem(USAGE_NOTICE_KEY) !== null;
  } catch {
    // Without storage nothing is counted anyway.
  }
  let line = null;
  let seen = 0;
  let last;
  let timer;

  function stop() {
    window.clearInterval(timer);
    timer = undefined;
  }

  function markTold() {
    told = true;
    try {
      window.localStorage.setItem(USAGE_NOTICE_KEY, "1");
    } catch {
      // Shown again on the next visit.
    }
  }

  function takeAway() {
    if (!line) return;
    const host = line.parentElement;
    const hadFocus = line.contains(document.activeElement);
    line.remove();
    line = null;
    if (hadFocus && host) {
      // Keep the keyboard where it was, also inside the player.
      if (!host.hasAttribute("tabindex")) host.setAttribute("tabindex", "-1");
      host.focus({ preventScroll: true });
    }
  }

  function button(name, onPress) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "btn-ghost focus-ring";
    element.textContent = name;
    element.addEventListener("click", () => {
      onPress();
      markTold();
      takeAway();
    });
    return element;
  }

  function build() {
    const element = document.createElement("aside");
    element.id = "usageNotice";
    element.className = "mb-4 flex flex-wrap items-center gap-3 text-sm text-muted";
    element.setAttribute("aria-label", "Usage totals");
    const text = document.createElement("p");
    text.className = "min-w-0";
    text.setAttribute("role", "status");
    text.textContent = USAGE_NOTICE_TEXT;
    element.append(text, button("Turn off", turnOff), button("OK", () => {}));
    return element;
  }

  // In the page's own flow, so that it covers no video and no button.
  function place(where) {
    const anchor =
      where === "player"
        ? document.querySelector("#playerModal .video-modal__stage")
        : document.getElementById("viewContainer");
    if (!anchor) return;
    line = line || build();
    if (where === "player") {
      if (anchor.nextElementSibling !== line) anchor.after(line);
    } else if (anchor.previousElementSibling !== line) {
      anchor.before(line);
    }
  }

  function tick() {
    if (told) {
      // It stays until it is answered or its place is closed, then never returns.
      if (line && line.getBoundingClientRect().height > 0) return;
      takeAway();
      stop();
      return;
    }
    if (!enabled()) {
      // Off, by the visitor or by their browser: there is nothing to tell.
      takeAway();
      last = undefined;
      return;
    }
    const where = surface();
    if (where) place(where);
    if (!where || !line || !inView(line)) {
      last = undefined;
      return;
    }
    const now = window.performance.now();
    if (last !== undefined) seen += Math.max(0, Math.min(2 * TICK_MS, now - last));
    last = now;
    if (seen >= IN_VIEW_MS) markTold();
  }

  if (!told) timer = window.setInterval(tick, TICK_MS);

  return {
    told: () => told,
    /** The visitor read the same beside the switch, and turned counting on. */
    toldBesideSwitch() {
      markTold();
      takeAway();
    },
  };
}
