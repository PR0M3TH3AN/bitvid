// Import this before the page's modules: the site's admin is then an account
// made up for tests, so a test can sign the admins' lists itself.
import { registerHooks } from "node:module";
import { getPublicKey, nip19 } from "nostr-tools";

export const ADMIN_KEY = Uint8Array.from(Buffer.from("a7".repeat(32), "hex"));
export const withMadeUpAdmin = (source) =>
  String(source).replace(
    /(ADMIN_SUPER_NPUB =\s*)"npub1[^"]+"/,
    `$1"${nip19.npubEncode(getPublicKey(ADMIN_KEY))}"`,
  );

registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    return url.endsWith("/config/instance-config.js")
      ? { ...loaded, source: withMadeUpAdmin(loaded.source) }
      : loaded;
  },
});
