/**
 * The site's admin as an account made up for these tests. Its lists are really
 * signed and come from a relay, as on the live site, where only the creators on
 * the approved list are shown.
 */
import { finalizeEvent, getPublicKey, nip19 } from "nostr-tools";

export const keyOf = (byte: string) => Uint8Array.from(Buffer.from(byte.repeat(32), "hex"));
const ADMIN_KEY = keyOf("a7");

export const adminList = (name: "whitelist" | "blacklist", keys: Uint8Array[], secondsAgo = 1000) =>
  finalizeEvent({
    kind: 30000,
    created_at: Math.floor(Date.now() / 1000) - secondsAgo,
    content: "",
    tags: [["d", `bitvid:admin:${name}`], ...keys.map((key) => ["p", getPublicKey(key)])],
  }, ADMIN_KEY);

export const SITE_CONFIG = "/config/instance-config.js";

/** The site's settings, with the made-up admin instead of the real one. */
export const withMadeUpAdmin = (settings: string) =>
  settings.replace(
    /(ADMIN_SUPER_NPUB =\s*)"npub1[^"]+"/,
    `$1"${nip19.npubEncode(getPublicKey(ADMIN_KEY))}"`,
  );
