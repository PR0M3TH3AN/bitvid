// BitPulse public surface counters. Standalone first-party script, no remote dependencies.
(() => {
  "use strict";
  if (window.BitPulseUsage) return;
  const hosts = {
    "https://bitvid.network": ["bitvid", "feed", "player"],
    "https://bitvid-beta.vercel.app": ["bitvid", "feed", "player"],
    "https://unstable.bitvid.network": ["bitvid", "feed", "player"],
  };
  const key = "bitpulse.usage.v1";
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
  const worlds = owner === "bitportal" || owner === "forge";
  const blocked = () =>
    navigator.globalPrivacyControl === true ||
    [navigator.doNotTrack, window.doNotTrack, navigator.msDoNotTrack].some(
      (value) => value === "1" || value === "yes",
    );
  const allowed = (app) => window === window.top && !!owner && app === owner;
  let failed = false;
  function refusal() {
    return worlds && document.cookie.split(/;\s*/).includes("__Secure-bpWorldsOff=1");
  }
  function enabled() {
    try {
      if (failed || blocked() || refusal()) return false;
      const value = localStorage.getItem(key);
      return value === null || value === "seen" || value === "on";
    } catch {
      return false;
    }
  }
  const listeners = new Set();
  function notify() {
    for (const fn of listeners) fn();
  }
  function change(on) {
    if (typeof on !== "boolean" || (on && blocked())) return;
    try {
      localStorage.setItem(key, on ? "on" : "off");
      if (worlds)
        document.cookie =
          "__Secure-bpWorldsOff=1; Path=/; Domain=bitblocks.network; Secure; SameSite=Strict; Max-Age=" +
          (on ? "0" : "34560000");
    } catch {
      failed = true;
    }
    notify();
  }
  // A privacy page can edit preferences without starting a counter.
  function bind(input, { app } = {}) {
    if (!input || input.type !== "checkbox") return () => {};
    if (!allowed(app)) {
      input.checked = false;
      input.disabled = true;
      return () => {};
    }
    function update() {
      input.checked = enabled();
      input.disabled = failed || blocked();
    }
    function save() { change(input.checked); }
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
    if (!allowed(app) || typeof eligible !== "function" || !document.body ||
        (mount && !(mount instanceof HTMLElement))) return inert;
    if (running) return running;
    let stopped = false, elapsed = 0, last, timer;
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
      label.append(input, worlds ? " Share anonymous usage totals across Portal and Forge" : " Share anonymous usage totals");
      mount.append(label);
      const cleanup = bind(input, {app});
      unmount = () => { cleanup(); label.remove(); };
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
      if (sent.has(slot) || !ready()) return;
      sent.add(slot);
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
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify({ v: 1, app, surface, metric }),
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
  window.BitPulseUsage = Object.freeze({ install, bind });
})();
