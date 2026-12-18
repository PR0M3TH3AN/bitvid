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
  let running;
  function install({ app, surface, eligible, mount } = {}) {
    const [allowed, ...surfaces] = hosts[location.origin] || [];
    if (
      window !== window.top ||
      !allowed ||
      app !== allowed ||
      typeof eligible !== "function" ||
      !document.body ||
      (mount && !(mount instanceof HTMLElement))
    )
      return inert;
    if (running) return running;
    const worlds = app === "bitportal" || app === "forge";
    const blocked = () =>
      navigator.globalPrivacyControl === true ||
      [navigator.doNotTrack, window.doNotTrack, navigator.msDoNotTrack].some(
        (value) => value === "1" || value === "yes",
      );
    let stopped = false,
      failed = false,
      elapsed = 0,
      last,
      timer,
      previous;
    const sent = new Set(),
      pending = new Set();
    const refusal = () =>
      worlds &&
      document.cookie.split(/;\s*/).includes("__Secure-bpWorldsOff=1");
    const read = () => {
      try {
        if (stopped || failed || blocked() || refusal()) return false;
        return ["seen", "on"].includes(localStorage.getItem(key));
      } catch {
        return false;
      }
    };
    let first = false;
    try {
      if (!blocked() && !refusal() && localStorage.getItem(key) === null) {
        localStorage.setItem(key, "seen");
        first = true;
      }
    } catch {
      failed = true;
    }
    function element(tag, styles) {
      const el = document.createElement(tag);
      Object.assign(el.style, styles);
      return el;
    }
    const panel = element("div", {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      gap: "8px",
      font: "14px/1.4 system-ui,sans-serif",
    });
    const buttonStyle = {
      font: "inherit",
      borderRadius: "8px",
      padding: "7px 11px",
      cursor: "pointer",
      color: "#f8fafc",
      backgroundColor: "#252741",
      border: "1px solid #9496af",
      minHeight: "34px",
    };
    const toggle = element("button", buttonStyle);
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute(
      "aria-label",
      worlds
        ? "Share usage totals across Portal and Forge"
        : "Share usage totals",
    );
    const info = element("div", {
      position: "fixed",
      right: "12px",
      bottom: "62px",
      maxWidth: "min(365px, calc(100vw - 24px))",
      maxHeight: "70vh",
      overflow: "auto",
      boxSizing: "border-box",
      padding: "14px",
      borderRadius: "12px",
      backgroundColor: "#17192f",
      color: "#fff",
      boxShadow: "0 4px 24px #0004",
      zIndex: "2147483646",
      font: "14px/1.45 system-ui,sans-serif",
      textAlign: "left",
    });
    const copy = element("p", {
      margin: "0 0 10px",
      font: "inherit",
      color: "inherit",
    });
    copy.textContent =
      "BitPulse counts public views at 10 and 30 visible seconds to improve this " +
      (worlds ? "experience. One choice covers Portal and Forge." : "site.") +
      " No account or page address is sent. Cloudflare handles the connection, including your IP. Only daily totals are saved.";
    function button(text, fn) {
      const el = element("button", buttonStyle);
      el.type = "button";
      el.textContent = text;
      el.onclick = fn;
      return el;
    }
    const more = button("Privacy", () => {
      info.hidden = !info.hidden;
      more.setAttribute("aria-expanded", String(!info.hidden));
    });
    const off = button("Turn off", () => {
      setEnabled(false);
      close();
    });
    const done = button("Close", close);
    done.style.marginLeft = "8px";
    function close() {
      info.hidden = true;
      more.setAttribute("aria-expanded", "false");
      more.focus({ preventScroll: true });
    }
    info.hidden = !first;
    more.setAttribute("aria-expanded", String(first));
    info.append(copy, off, done);
    panel.append(toggle, more);
    if (!mount)
      Object.assign(panel.style, {
        position: "fixed",
        bottom: "12px",
        right: "12px",
        zIndex: "2147483645",
      });
    (mount || document.body).append(panel);
    document.body.append(info);
    function reset() {
      last = undefined;
      elapsed = 0;
      for (const controller of pending) controller.abort();
      pending.clear();
    }
    function sync() {
      const on = read();
      if (!on) reset();
      if (previous !== on) {
        previous = on;
        toggle.textContent = on ? "Usage totals on" : "Usage totals off";
        toggle.setAttribute("aria-checked", String(on));
        off.hidden = !on;
      }
      toggle.disabled = blocked() || failed;
      if (toggle.disabled) toggle.textContent = "Usage off · privacy setting";
      return on;
    }
    function setEnabled(on) {
      if (stopped || typeof on !== "boolean" || (on && blocked())) return;
      try {
        localStorage.setItem(key, on ? "on" : "off");
        if (worlds)
          document.cookie =
            "__Secure-bpWorldsOff=1; Path=/; Domain=bitblocks.network; Secure; SameSite=Strict; Max-Age=" +
            (on ? "0" : "34560000");
      } catch {
        failed = true;
      }
      sync();
    }
    toggle.onclick = () => {
      setEnabled(!read());
      close();
    };
    function ready() {
      try {
        return (
          document.visibilityState === "visible" &&
          !document.prerendering &&
          panel.isConnected &&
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
      stopped = true;
      clearInterval(timer);
      reset();
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("pagehide", pause);
      info.remove();
      panel.remove();
      running = undefined;
    }
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("pagehide", pause);
    running = Object.freeze({ stop, setEnabled, enabled: read, setSurface });
    tick();
    timer = setInterval(tick, 1000);
    return running;
  }
  window.BitPulseUsage = Object.freeze({ install });
})();
