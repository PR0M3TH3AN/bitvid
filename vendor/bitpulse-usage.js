// BitPulse public surface counters. Standalone first-party script, no remote dependencies.
(() => {
  "use strict";
  if (window.BitPulseUsage) return;
  const hosts = {
    "https://bitvid.network": ["bitvid", "feed", "player"],
    "https://bitvid-beta.vercel.app": ["bitvid", "feed", "player"],
    "https://beta.bitvid.network": ["bitvid", "feed", "player"],
    "https://unstable.bitvid.network": ["bitvid", "feed", "player"],
  };
  // Daily counts this address may send: name -> [app, times a page, words, words].
  const counts = {};
  // Addresses that count signed-in pages or play.
  const inside = {};
  const shared = {};
  const key = "bitpulse.usage.v1";
  // One switch and one notice for every address on bitblocks.network, in two cookies.
  const across = /^https:\/\/([a-z-]+\.)?bitblocks\.network$/.test(
    location.origin,
  );
  const offCookie = "__Secure-bpWorldsOff";
  const toldCookie = "__Secure-bpTold";
  // Somebody whose browser asks sites not to count may turn it on themself, for one site
  // (the owner, 23 December 2026). On bitblocks.network this names the sites where they
  // did, so that switching off on any of them ends it on all.
  const pressedKey = "bitpulse.usage.pressed";
  const pressedCookie = "__Secure-bpPressed";
  const site = location.origin.replace(/^https:\/\//, "").split(".")[0];
  const YEAR = 34560000;
  const cookie = (name) =>
    document.cookie
      .split(/;\s*/)
      .find((c) => c.startsWith(name + "="))
      ?.slice(name.length + 1);
  const keep = (name, value, age) => {
    document.cookie =
      name +
      "=" +
      value +
      "; Path=/; Domain=bitblocks.network; Secure; SameSite=Strict; Max-Age=" +
      age;
  };
  // Nothing is sent until the words have been shown: no count, and no view either where
  // an address has counts. Version 3 says more than 2: how
  // far someone got in a feed or a game. Told once on bitblocks.network covers all of it,
  // so every address there has the same words.
  const wordsKey = "bitpulse.usage.words";
  const games = "level-start" in (counts[location.origin] || {});
  const version = across || games ? 3 : 2;
  const words =
    "BitPulse counts views. It may also count what kind of page, feature and device was used, whether it worked, how it ended and how well it ran. " +
    (across || inside[location.origin]
      ? "That can include pages you're signed in to, and games. "
      : "") +
    (across
      ? "It may count how far down a list you went, and whether what you opened was near the top. "
      : "") +
    (version === 3
      ? "In our own games it may count which part you reached and how you rated it. "
      : "") +
    "It never sends an account, a page address, or which " +
    (version === 3 ? "post, " : "") +
    "product, person, place or file it was. " +
    (across ? "This covers every page on bitblocks.network. " : "") +
    "Cloudflare handles the connection, including your IP. These counts are saved only as daily totals.";
  // For a small notice, shown first, with the whole text one press away.
  const shortWords =
    "BitPulse, our own counter, counts how pages " +
    (version === 3 ? "and games " : "") +
    "on " +
    (across
      ? "bitblocks.network"
      : location.origin.replace(/^https:\/\/(www\.)?/, "")) +
    " are used and how well they run" +
    (across || inside[location.origin] ? ", also when you're signed in" : "") +
    ". These counts are saved only as daily totals, never with your account.";
  // Someone who switched off on one address before there was one switch meant "off", so
  // it is told to the others, once. Not again: they may switch on elsewhere later.
  const movedKey = "bitpulse.usage.across";
  const inert = Object.freeze({
    enabled: () => false,
    stop() {},
    setEnabled() {},
    setSurface() {},
  });
  // One milestone per public surface for the entire document, including remounts.
  const sent = new Set();
  let running;
  const [owner, ...surfaces] = hosts[location.origin] || [];
  // Our own worlds also count inside BitPortal's frame, when the browser itself says that
  // every page above is BitPortal's. A browser that can't say counts nothing.
  const above = [...(location.ancestorOrigins || [])];
  const top =
    window === window.top ||
    (owner === "worlds" &&
      above.length > 0 &&
      above.every((origin) => origin === "https://portal.bitblocks.network"));
  const blocked = () =>
    navigator.globalPrivacyControl === true ||
    [navigator.doNotTrack, window.doNotTrack, navigator.msDoNotTrack].some(
      (value) => value === "1" || value === "yes",
    );
  const allowed = (app) => top && !!owner && app === owner;
  let failed = false;
  function refusal() {
    return across && cookie(offCookie) === "1";
  }
  const pressedOn = () => (cookie(pressedCookie) || "").split(".");
  function enabled() {
    try {
      if (failed || refusal()) return false;
      const value = localStorage.getItem(key);
      if (blocked())
        return (
          value === "on" &&
          localStorage.getItem(pressedKey) === "1" &&
          (!across || pressedOn().includes(site))
        );
      return value === null || value === "seen" || value === "on";
    } catch {
      return false;
    }
  }
  try {
    if (
      across &&
      top &&
      localStorage.getItem(key) === "off" &&
      localStorage.getItem(movedKey) === null
    ) {
      keep(offCookie, 1, YEAR);
      localStorage.setItem(movedKey, "1");
    }
    // Some browsers keep a page's cookies for a week only, so each visit renews them.
    if (across && top)
      for (const name of [offCookie, toldCookie, pressedCookie])
        if (cookie(name)) keep(name, cookie(name), YEAR);
  } catch {
    // Without storage nothing is counted anyway.
  }
  const listeners = new Set();
  function notify() {
    for (const fn of listeners) fn();
  }
  // Against the browser's wish only a person's own press turns it on, never code.
  const canPress = !!navigator.userActivation;
  function change(on) {
    if (typeof on !== "boolean") return;
    const against = on && blocked();
    if (against && !(canPress && navigator.userActivation.isActive))
      return notify();
    try {
      if (against) localStorage.setItem(pressedKey, "1");
      else if (!on && localStorage.getItem(pressedKey) !== null)
        localStorage.setItem(pressedKey, "0");
      if (across) {
        if (against)
          keep(
            pressedCookie,
            [...new Set([...pressedOn(), site])].filter(Boolean).join("."),
            YEAR,
          );
        else if (!on && cookie(pressedCookie)) keep(pressedCookie, 0, 0);
      }
      localStorage.setItem(key, on ? "on" : "off");
      if (across) {
        localStorage.setItem(movedKey, "1");
        keep(offCookie, 1, on ? 0 : YEAR);
      }
    } catch {
      failed = true;
    }
    if (!on) {
      held.length = 0;
      for (const controller of counting) controller.abort();
    }
    notify();
  }
  // What to say beside the switch when the browser asks sites not to count. Else "".
  function switchWords() {
    if (!blocked()) return "";
    const asks = "Your browser asks sites not to count you";
    if (enabled()) return asks + ". You turned counting on for this site.";
    return (
      asks +
      ", so counting is off here." +
      (canPress && !failed ? " You can turn it on for this site." : "")
    );
  }
  function post(body, pending) {
    // Tells the collector why this comes although the browser asks. It isn't saved.
    if (blocked()) body = { ...body, pressed: true };
    const controller = new AbortController();
    pending.add(controller);
    const expiry = setTimeout(() => controller.abort(), 5000);
    try {
      fetch("https://collect.relay.bitblocks.network/v1/totals", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        // A press on a link counts too, although its page is leaving.
        keepalive: true,
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
        .catch(() => {})
        .finally(() => {
          clearTimeout(expiry);
          pending.delete(controller);
        });
    } catch {
      clearTimeout(expiry);
      pending.delete(controller);
    }
  }
  const names = (top && counts[location.origin]) || {};
  const held = [];
  const counting = new Set();
  const made = new Map();
  // The same for one UTC day, for pages that stay open for days.
  const madeToday = new Map();
  let madeOn;
  function noticed() {
    try {
      return (
        Number(localStorage.getItem(wordsKey)) >= version ||
        (across && Number(cookie(toldCookie)) >= version)
      );
    } catch {
      return false;
    }
  }
  // True while this person still has to be shown the words, by the app's own
  // notice. False for anyone who turned counting off.
  function needsNotice() {
    return Object.keys(names).length > 0 && enabled() && !noticed();
  }
  // Call once the notice is really in front of them.
  function noticeShown() {
    try {
      localStorage.setItem(wordsKey, String(version));
      if (across) keep(toldCookie, version, YEAR);
    } catch {
      return;
    }
    for (const body of held.splice(0)) if (enabled()) post(body, counting);
  }
  // Count one outcome. A name or word that isn't on the list is dropped.
  function count(name, a, b) {
    try {
      if (!Object.hasOwn(names, name) || !enabled()) return;
      const [app, times, first, second, daily] = names[name];
      const listed = (list, word) =>
        (Object.hasOwn(shared, list) ? shared[list] : list)
          .split(" ")
          .includes(word);
      if (!listed(first, a) || (second ? !listed(second, b) : b !== undefined))
        return;
      const slot = times ? name : [name, a, b].join();
      const today = new Date().toISOString().slice(0, 10);
      if (madeOn !== today) madeToday.clear();
      madeOn = today;
      const so = daily ? madeToday : made;
      const used = so.get(slot) || 0;
      if (used >= (times || 1)) {
        // Says once that there was more than this, or a flat top looks like the truth.
        if (daily && times > 1) count("day-full", name);
        return;
      }
      so.set(slot, used + 1);
      const body = { v: 2, app, count: name, a };
      if (second) body.b = b;
      if (noticed()) post(body, counting);
      else if (held.length < 40) held.push(body);
    } catch {
      // Counting must never get in an app's way.
    }
  }
  function step(ms, ends, list) {
    if (typeof ms !== "number" || !(ms >= 0) || !shared[list]) return;
    const at = ends.findIndex((end) => ms < end);
    return shared[list].split(" ").at(at);
  }
  const time = (ms) =>
    step(ms, [500, 1000, 2000, 4000, 8000, 15000, 30000, 60000], "@time");
  const waited = (ms) => step(ms, [100, 300, 1000, 3000, 8000], "@wait");
  const arrived = (ms) => step(ms, [300, 700, 1500, 3000, 8000], "@arrive");
  const busy = (ms) => step(ms, [1, 100, 300, 700, 1500, 3000], "@busy");
  const work = (ms) => step(ms, [16, 50, 200], "@work");
  const played = (ms) =>
    step(ms, [30000, 60000, 120000, 300000, 900000], "@play");
  // A privacy page can edit preferences without starting a counter.
  // `note` is an element of the page's own for switchWords, kept up to date here.
  function bind(input, { app, note } = {}) {
    if (!input || input.type !== "checkbox") return () => {};
    if (!allowed(app)) {
      input.checked = false;
      input.disabled = true;
      if (note) note.hidden = true;
      return () => {};
    }
    function update() {
      input.checked = enabled();
      input.disabled = failed || (blocked() && !canPress);
      if (!note) return;
      note.textContent = switchWords();
      note.hidden = !note.textContent;
    }
    function save() {
      change(input.checked);
    }
    input.addEventListener("change", save);
    listeners.add(update);
    window.addEventListener("storage", update);
    window.addEventListener("pageshow", update);
    window.addEventListener("focus", update);
    update();
    return () => {
      listeners.delete(update);
      input.removeEventListener("change", save);
      window.removeEventListener("storage", update);
      window.removeEventListener("pageshow", update);
      window.removeEventListener("focus", update);
    };
  }
  function install({ app, surface, eligible, mount } = {}) {
    if (
      !allowed(app) ||
      typeof eligible !== "function" ||
      !document.body ||
      (mount && !(mount instanceof HTMLElement))
    )
      return inert;
    if (running) return running;
    let stopped = false,
      elapsed = 0,
      last,
      timer;
    const pending = new Set();
    const read = () => !stopped && enabled();
    try {
      if (!blocked() && !refusal() && localStorage.getItem(key) === null)
        localStorage.setItem(key, "seen");
    } catch {
      failed = true;
    }
    let unmount;
    if (mount) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      label.append(
        input,
        across
          ? " Share anonymous usage totals across bitblocks.network"
          : " Share anonymous usage totals",
      );
      const note = document.createElement("p");
      mount.append(label, note);
      const cleanup = bind(input, { app, note });
      unmount = () => {
        cleanup();
        label.remove();
        note.remove();
      };
    }
    function reset() {
      last = undefined;
      elapsed = 0;
      for (const controller of pending) controller.abort();
      pending.clear();
    }
    function sync() {
      const on = read();
      if (!on) reset();
      return on;
    }
    function setEnabled(on) {
      if (!stopped) change(on);
    }
    function ready() {
      try {
        return (
          document.visibilityState === "visible" &&
          !document.prerendering &&
          surfaces.includes(surface) &&
          eligible() === true &&
          read()
        );
      } catch {
        return false;
      }
    }
    function count(metric) {
      const slot = surface + "/" + metric;
      // Before the notice it waits. It goes with the first tick after, if they're still here.
      if (sent.has(slot) || needsNotice() || !ready()) return;
      sent.add(slot);
      post({ v: 1, app, surface, metric }, pending);
    }
    function tick() {
      if (!sync() || !ready()) {
        last = undefined;
        return;
      }
      const now = performance.now();
      if (last !== undefined)
        elapsed += Math.max(0, Math.min(1250, now - last));
      last = now;
      if (elapsed >= 10000) count("view");
      if (elapsed >= 30000) count("active30");
    }
    function pause() {
      last = undefined;
    }
    function setSurface(value) {
      if (!stopped && surface !== value) {
        reset();
        surface = value;
      }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      reset();
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("pagehide", pause);
      listeners.delete(sync);
      unmount?.();
      running = undefined;
    }
    listeners.add(sync);
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("pagehide", pause);
    running = Object.freeze({ stop, setEnabled, enabled: read, setSurface });
    tick();
    timer = setInterval(tick, 1000);
    return running;
  }
  window.BitPulseUsage = Object.freeze({
    install,
    bind,
    count,
    time,
    waited,
    arrived,
    busy,
    work,
    played,
    // An address with no counts keeps its own older words.
    words: Object.keys(names).length ? words : "",
    shortWords: Object.keys(names).length ? shortWords : "",
    needsNotice,
    noticeShown,
    switchWords,
  });
})();
