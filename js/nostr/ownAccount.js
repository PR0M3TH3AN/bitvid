// A signer here belongs to one account and signs for that one only.

const HEX = /^[0-9a-f]{64}$/;
const JUST_NOW_MS = 5000;
const guarded = new WeakMap();
const listeners = new Set();
let lastRefusal = null;
let presses = 0;
let toldAt = {};

export const OTHER_ACCOUNT = "signer-other-account";
export const OTHER_EVENT = "signer-other-event";

const MESSAGES = {
  extension:
    "Your Nostr extension is on another account now. Switch it back, then try again.",
  remote: "Your signer is on another account now. Switch it back, then try again.",
  event: "Your signer sent back something other than bitvid asked for. Nothing was sent.",
  page: "You're signed in with another account now. Reload the page, then try again.",
};
const KINDS = { extension: "extension", nip07: "extension", nip46: "remote" };

const clean = (key) => (typeof key === "string" ? key.trim().toLowerCase() : "");

/** Two known accounts that aren't the same. */
export function isOtherAccount(one, two) {
  const [a, b] = [clean(one), clean(two)];
  return HEX.test(a) && HEX.test(b) && a !== b;
}

const refusal = (message, code) => {
  lastRefusal = { message, at: Date.now() };
  // Work in the background can be refused again and again: said once per press.
  if (toldAt.press !== presses || toldAt.message !== message) {
    toldAt = { press: presses, message };
    listeners.forEach((listener) => listener(message));
  }
  const error = new Error(message);
  error.code = code;
  return error;
};

/** Tells whoever listens, and returns the error to throw. */
export const otherAccountError = (signerType) =>
  refusal(MESSAGES[KINDS[signerType] || "page"], OTHER_ACCOUNT);

const partsOf = (event) => ({
  kind: event?.kind,
  content: event?.content,
  tags: JSON.stringify(event?.tags),
});

/** Is what came back what was asked for? */
const isSameEvent = (asked, signed) =>
  Object.keys(asked).every(
    (part) => asked[part] === undefined || asked[part] === partsOf(signed)[part],
  );

export function onOtherAccount(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** With the next press the reason belongs to something past. */
export function forgetRefusalOnPress(target) {
  ["pointerdown", "keydown"].forEach((type) =>
    target?.addEventListener?.(type, () => {
      lastRefusal = null;
      presses += 1;
    }, true),
  );
}

/** Goes up with every press. */
export const pressCount = () => presses;

/** Why the last thing wasn't signed, if that was just now. */
export function justRefused() {
  return lastRefusal && Date.now() - lastRefusal.at < JUST_NOW_MS
    ? lastRefusal.message
    : "";
}

/**
 * From here on this signer signs only for its own account, and hands out only
 * what bears that account's name.
 */
export function keepToOwnAccount(signer, pubkey = signer?.pubkey) {
  const sign = signer?.signEvent;
  if (typeof sign !== "function" || guarded.get(signer) === sign) {
    return signer;
  }
  if (!HEX.test(clean(pubkey))) {
    return signer;
  }
  const signOwn = async (event, ...rest) => {
    if (isOtherAccount(event?.pubkey, pubkey)) {
      throw otherAccountError("page");
    }
    const asked = partsOf(event);
    const signed = await sign.call(signer, event, ...rest);
    if (isOtherAccount(signed?.pubkey, pubkey)) {
      throw otherAccountError(signer.type);
    }
    // An answer without a name isn't this account's either.
    if (!HEX.test(clean(signed?.pubkey)) || !isSameEvent(asked, signed)) {
      throw refusal(MESSAGES.event, OTHER_EVENT);
    }
    return signed;
  };
  try {
    signer.signEvent = signOwn;
    guarded.set(signer, signOwn);
  } catch {
    // A signer that can't be changed stays as it is.
  }
  return signer;
}
