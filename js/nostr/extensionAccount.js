// An extension is asked for its account before it encrypts something.
import { runNip07WithRetry } from "./nip07Permissions.js";
import { isOtherAccount, otherAccountError, OTHER_ACCOUNT, pressCount } from "./ownAccount.js";
import { getActiveSigner } from "../nostrClientRegistry.js";
import { getSavedProfiles } from "../state/cache.js";

/** Did this account sign in with an extension? */
export function signsWithExtension(pubkey) {
  const saved = getSavedProfiles().find((entry) => entry?.pubkey === pubkey);
  return !saved?.authType || saved.authType === "nip07";
}

// One press can seal several things. The extension is asked once for them.
const SAME_PRESS_MS = 10_000;
const answers = new WeakMap();

function askOnce(extension) {
  const last = answers.get(extension);
  if (last?.press === pressCount() && Date.now() - last.at < SAME_PRESS_MS) {
    return last.answer;
  }
  const answer = runNip07WithRetry(() => extension.getPublicKey(), {
    label: "extension.getPublicKey",
  });
  const asked = { press: pressCount(), at: Date.now(), answer };
  answers.set(extension, asked);
  answer.catch(() => answers.delete(extension));
  return answer;
}

export async function askForOwnAccount(extension, pubkey) {
  if (!pubkey || typeof extension?.getPublicKey !== "function") {
    return;
  }
  const now = await askOnce(extension);
  if (isOtherAccount(now, pubkey)) {
    answers.delete(extension);
    throw otherAccountError("extension");
  }
}

/** After a failure: the error to throw if the extension's account is the reason. */
export async function otherAccountIsWhy(pubkey) {
  const type = getActiveSigner()?.type;
  const extension = globalThis.window?.nostr;
  if (!extension || !(type ? /^(extension|nip07)$/.test(type) : signsWithExtension(pubkey))) {
    return null;
  }
  answers.delete(extension);
  try {
    await askForOwnAccount(extension, pubkey);
  } catch (error) {
    return error?.code === OTHER_ACCOUNT ? error : null;
  }
  return null;
}

/** The extension's nip04 or nip44, sealing only for the account it was made for. */
export function sealForOwnAccount(module, extension, pubkey) {
  if (!module || typeof module !== "object") {
    return module;
  }
  const own = {};
  if (typeof module.encrypt === "function") {
    own.encrypt = async (...args) => {
      await askForOwnAccount(extension, pubkey);
      return module.encrypt(...args);
    };
  }
  if (typeof module.decrypt === "function") {
    own.decrypt = (...args) => module.decrypt(...args);
  }
  if (module.v2 && typeof module.v2 === "object") {
    own.v2 = sealForOwnAccount(module.v2, extension, pubkey);
  }
  return own;
}
