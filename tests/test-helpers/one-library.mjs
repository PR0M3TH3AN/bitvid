// In a browser the page has one copy of its Nostr library, the one in vendor/. In
// Node its start-up code finds the npm copy first and leaves it in the window,
// and the page takes it from there the first time it checks a signature. The two
// close a connection differently, so a test would change its library half-way.
// Call this once js/nostr/client.js has been imported.
import { getCachedNostrTools, rememberNostrTools } from "../../js/nostr/toolkit.js";

export function useOnly(library) {
  const scope = globalThis.window ?? globalThis;
  for (const name of ["__BITVID_CANONICAL_NOSTR_TOOLS__", "NostrTools"]) {
    Object.defineProperty(scope, name, { configurable: true, writable: true, value: library });
  }
  rememberNostrTools(library);
}

export const libraryInUse = () => getCachedNostrTools();
