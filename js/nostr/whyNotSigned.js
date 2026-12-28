// What to tell somebody when their signer didn't sign.

const DECLINED = /reject|denied|declin|cancel|refus/i;
const NO_ANSWER = /time(?:d )?[- ]?out/i;
const unsigned = new WeakSet();

/** Marks a failure as one before anything was signed, so before anything was sent. */
export function markUnsigned(error) {
  if (error && typeof error === "object") {
    unsigned.add(error);
  }
  return error;
}

/** "You declined in your signer.", "Your signer didn't answer.", or "". */
export function whyNotSigned(error) {
  if (!unsigned.has(error)) {
    return "";
  }
  const message = String(error.message || "");
  if (error.code === "timeout" || NO_ANSWER.test(message)) {
    return "Your signer didn't answer.";
  }
  return DECLINED.test(message) ? "You declined in your signer." : "";
}

/** Only for what is signed before anything goes out. Otherwise `fallback`. */
export function whyNotPublished(error, fallback) {
  if (!unsigned.has(error)) {
    return fallback;
  }
  const why = whyNotSigned(error);
  const isDeclined = why.startsWith("You declined");
  return [why, "Nothing was published.", isDeclined ? "" : "Try again."]
    .filter(Boolean)
    .join(" ");
}
