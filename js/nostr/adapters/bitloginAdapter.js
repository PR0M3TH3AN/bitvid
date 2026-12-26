// js/nostr/adapters/bitloginAdapter.js
//
// Wraps a live <bitlogin-auth> element (already signed in) as a signer matching
// the same shape as nip07Adapter/nsecAdapter/nip46Adapter. Never touches
// window.nostr and never sees the private key -- every call is proxied through
// the element's own crypto Web Worker (see BitLogin's README, "Embedding
// BitLogin" -> element-scoped methods).
//
// The element stays on the page and can lock, sign out or go on to another
// account by itself. So one of these signers belongs to one account: it waits
// while BitLogin is locked, and it is over for good once that account has left.

function signedOutError() {
  const error = new Error("You're signed out of BitLogin.");
  error.code = "signer-disconnected";
  return error;
}

/**
 * @param {HTMLElement} widgetElement
 * @param {string} pubkey
 * @param {{ onSignWaits?: () => void }} [options] - called when something has to
 *   be signed while BitLogin is locked.
 */
export function createBitloginAdapter(widgetElement, pubkey, { onSignWaits } = {}) {
  const ownPubkey = typeof pubkey === "string" ? pubkey : "";
  let paused = false;
  let released = false;
  let waiting = [];

  const settleWaiting = (settle) => {
    const those = waiting;
    waiting = [];
    those.forEach(settle);
  };

  const whenReady = () => {
    if (released) {
      return Promise.reject(signedOutError());
    }
    if (!paused) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
  };

  const release = () => {
    released = true;
    paused = false;
    settleWaiting(({ reject }) => reject(signedOutError()));
  };

  const run = async (use, { isSigning = false } = {}) => {
    for (;;) {
      if (isSigning && paused) {
        onSignWaits?.();
      }
      await whenReady();
      try {
        const result = await use();
        // Answered after this account had left, maybe with the next one's key.
        if (released || (result?.pubkey && ownPubkey && result.pubkey !== ownPubkey)) {
          throw signedOutError();
        }
        return result;
      } catch (error) {
        if (released) {
          throw signedOutError();
        }
        if (!paused) {
          // A lock closes by itself, and the element looks only now and then.
          // If that is why this failed, it says so now and we wait.
          try {
            await widgetElement.noticeLocked?.();
          } catch {
            // Then the first error stands.
          }
        }
        if (!paused) {
          throw released ? signedOutError() : error;
        }
      }
    }
  };

  const signer = {
    type: "bitlogin",
    pubkey: ownPubkey,
    metadata: async () => null,
    relays: async () => null,
    signEvent: (event) =>
      run(() => widgetElement.signEvent(event), { isSigning: true }),
    nip44Encrypt: (peerPubkey, plaintext) =>
      run(() => widgetElement.nip44Encrypt(peerPubkey, plaintext)),
    nip44Decrypt: (peerPubkey, payload) =>
      run(() => widgetElement.nip44Decrypt(peerPubkey, payload)),
    nip04Encrypt: (peerPubkey, plaintext) =>
      run(() => widgetElement.nip04Encrypt(peerPubkey, plaintext)),
    nip04Decrypt: (peerPubkey, payload) =>
      run(() => widgetElement.nip04Decrypt(peerPubkey, payload)),
    requestPermissions: async () => ({ ok: true }),
    /** BitLogin is locked: what is asked from here on waits. */
    pause: () => {
      paused = !released;
    },
    /** Open again, with the same account. */
    resume: () => {
      paused = false;
      if (!released) {
        settleWaiting(({ resolve }) => resolve());
      }
    },
    isPaused: () => paused,
    whenReady,
    /** This account has left BitLogin. The element may hold another by now. */
    release,
    isReleased: () => released,
    destroy: async () => {
      if (released) {
        return;
      }
      release();
      try {
        await widgetElement.logout();
      } catch (error) {
        // The element is permanently mounted and reused for the next sign-in;
        // a failed logout here shouldn't block switching to another signer.
      }
    },
    canSign: () => true,
    capabilities: {
      sign: true,
      nip44: true,
      nip04: true,
    },
  };

  return signer;
}
