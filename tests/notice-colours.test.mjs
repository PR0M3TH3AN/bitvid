// Scenario (SCN-notice-colours):
//   Given a notice over the page's header, light or dark,
//   When somebody reads it,
//   Then its ground is solid and its words stand out enough (WCAG AA, 4.5).
//   The same for the badges and marks that stand on the page itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = read("../css/tokens.css");
const styles = read("../css/tailwind.source.css");
const block = (css, selector) => {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, selector);
  return css.slice(start, css.indexOf("}", start));
};
const values = (text) =>
  Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
const shared = values(block(tokens, ":root"));
const LOOKS = {
  light: { ...shared, ...values(block(tokens, ':root[data-theme="light"]')) },
  dark: { ...shared, ...values(block(tokens, ":root:not([data-theme])")) },
};

function colour(look, value) {
  const name = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (name) return colour(look, look[name]);
  const [r, g, b, alpha = 1] = value.match(/^rgb\((.+)\)$/)[1].match(/[\d.]+/g).map(Number);
  return { rgb: [r, g, b], alpha };
}
const over = (top, share, ground) => ground.map((part, index) => top[index] * share + part * (1 - share));
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((part) => part / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one, other) => {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};
const TINT = Number(block(styles, ".torrent-toast::before").match(/opacity: ([\d.]+)/)[1]);

for (const [name, look] of Object.entries(LOOKS)) {
  for (const kind of ["info", "success", "warning", "critical"]) {
    test(`${kind} notice, ${name}: solid, and its words can be read`, () => {
      const own = { ...look, ...values(block(styles, `.notification-banner--${kind},\n  .torrent-toast--${{ critical: "error", warning: "warn" }[kind] || kind}`)) };
      const ground = colour(own, own["--notify-background"]);
      const words = colour(own, own["--notify-foreground"]);
      assert.equal(ground.alpha, 1);
      assert.equal(words.alpha, 1);
      // The account notice has no tint; the others have it from the one accent to the other.
      assert.ok(contrast(words.rgb, ground.rgb) >= 4.5);
      for (const accent of ["--notify-accent", "--notify-accent-strong"]) {
        const tinted = over(colour(own, own[accent]).rgb, TINT, ground.rgb);
        assert.ok(contrast(words.rgb, tinted) >= 4.5, `${accent}: ${contrast(words.rgb, tinted).toFixed(2)}`);
      }
    });
  }
}

for (const [name, look] of Object.entries(LOOKS)) {
  const words = (kind) => colour(look, `var(--status-${kind}-on)`).rgb;
  const grounds = ["page", "card", "panel"].map((ground) => colour(look, `var(--color-${ground})`).rgb);
  for (const kind of ["info", "success", "warning", "danger", "private", "neutral"]) {
    test(`${kind} badge, ${name}: its words can be read, with its ground and without`, () => {
      const own = colour(look, `var(--status-${kind}-surface)`);
      for (const ground of grounds) {
        for (const under of [ground, over(own.rgb, own.alpha, ground)]) {
          const reached = contrast(words(kind), under);
          assert.ok(reached >= 4.5, `on ${under.map(Math.round)}: ${reached.toFixed(2)}`);
        }
      }
    });
  }
  test(`a mark on the solid warning colour, ${name}`, () => {
    const mark = colour(look, "var(--color-warning-solid-on)").rgb;
    assert.ok(contrast(mark, colour(look, "var(--status-warning)").rgb) >= 4.5);
  });
}

test("notices take their ground and their words from these values", () => {
  assert.match(block(styles, ".notification-banner,\n  .torrent-toast"), /background: var\(--notify-background\);\s*color: var\(--notify-foreground\);/);
});
