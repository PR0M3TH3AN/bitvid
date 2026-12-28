// The line that says once, in sight, that bitvid counts. Until it has been in
// view for five seconds, or was answered, nothing is counted.
//
// It gets its place before the cards or the player come, and once it was
// answered its place stays empty until the next view: nothing on the screen moves.

export const USAGE_NOTICE_KEY = "bitvid:usage-notice:shown";
export const USAGE_NOTICE_TEXT =
  "bitvid counts how often its lists and player are watched. Only daily totals, never your account or which video.";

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
 * @param {() => boolean} options.listOpen Whether the open view is a public list.
 */
export function createUsageNotice({ enabled, turnOff, surface, listOpen }) {
  let told = false;
  try {
    told = window.localStorage.getItem(USAGE_NOTICE_KEY) !== null;
  } catch {
    // Without storage nothing is counted anyway.
  }
  // One above the lists and one under the player, each in the page's own flow.
  const lines = { feed: null, player: null };
  const observers = [];
  let seen = 0;
  let last;
  let timer;

  const wanted = () => !told && enabled();
  const player = () => document.getElementById("playerModal");
  const playerOpen = () => !!player() && !player().closest('[hidden], .hidden, [aria-hidden="true"]');

  function markTold() {
    told = true;
    try {
      window.localStorage.setItem(USAGE_NOTICE_KEY, "1");
    } catch {
      // Shown again on the next visit.
    }
  }

  /** Empties the lines' places. They go with the next view, or when the player closes. */
  function clear() {
    for (const line of Object.values(lines)) {
      if (!line || line.inert) continue;
      const hadFocus = line.contains(document.activeElement);
      line.classList.add("invisible");
      line.setAttribute("aria-hidden", "true");
      line.inert = true;
      if (!hadFocus) continue;
      // Keep the keyboard where it was, also inside the player.
      const next = line.closest("[tabindex]") || line.nextElementSibling;
      if (!next) continue;
      if (!next.hasAttribute("tabindex")) next.setAttribute("tabindex", "-1");
      next.focus({ preventScroll: true });
    }
  }

  function remove(where) {
    lines[where]?.remove();
    lines[where] = null;
    if (told && !lines.feed && !lines.player) stop();
  }

  function button(name, onPress) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "btn-ghost focus-ring";
    element.textContent = name;
    element.addEventListener("click", () => {
      onPress();
      markTold();
      clear();
    });
    return element;
  }

  function build() {
    const element = document.createElement("aside");
    element.className = "mb-4 flex flex-wrap items-center gap-3 text-min-14 text-text";
    element.dataset.usageNotice = "";
    element.setAttribute("aria-label", "Usage totals");
    const text = document.createElement("p");
    text.className = "min-w-0";
    text.textContent = USAGE_NOTICE_TEXT;
    element.append(text, button("Turn off", turnOff), button("OK", () => {}));
    return element;
  }

  /** Runs when a view was just put in, before its cards. */
  function onView() {
    const view = document.getElementById("viewContainer");
    if (!view) return;
    if (!wanted() || !listOpen()) {
      remove("feed");
    } else if (!lines.feed && !view.querySelector('[data-testid="video-card"]')) {
      lines.feed = build();
      view.before(lines.feed);
    }
  }

  /** Only while the player is closed, so that nothing under the video moves. */
  function onPlayer() {
    if (playerOpen()) return;
    if (!wanted()) {
      remove("player");
    } else if (!lines.player?.isConnected) {
      const stage = player()?.querySelector(".video-modal__stage");
      if (!stage) return;
      lines.player = build();
      stage.after(lines.player);
    }
  }

  function tick() {
    onPlayer();
    if (!wanted()) {
      // Told, or off by the visitor or their browser: there is nothing to tell.
      if (!told) clear();
      last = undefined;
      return;
    }
    const where = surface();
    const line = where && lines[where];
    if (!line || line.inert || !inView(line)) {
      last = undefined;
      return;
    }
    const now = window.performance.now();
    if (last !== undefined) seen += Math.max(0, Math.min(2 * TICK_MS, now - last));
    last = now;
    if (seen >= IN_VIEW_MS) markTold();
  }

  function stop() {
    window.clearInterval(timer);
    for (const observer of observers.splice(0)) observer.disconnect();
  }

  return {
    told: () => told,
    /** Once the counter knows whether counting is on. */
    start() {
      if (told) return;
      timer = window.setInterval(tick, TICK_MS);
      for (const [id, onChange] of [["viewContainer", onView], ["modalContainer", onPlayer]]) {
        const target = document.getElementById(id);
        if (!target) continue;
        const observer = new MutationObserver(onChange);
        observer.observe(target, { childList: true });
        observers.push(observer);
        onChange();
      }
    },
    /** The visitor read the same beside the switch, and turned counting on. */
    toldBesideSwitch() {
      markTold();
      clear();
    },
  };
}
