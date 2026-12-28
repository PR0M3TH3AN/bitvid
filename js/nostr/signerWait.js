// A signer on another device may wait for its owner. The page says so meanwhile.

import { pressCount } from "./ownAccount.js";

// Time to fetch a phone, unlock it and read what is asked.
const PERSON_TIMEOUT_MS = 60_000;
const SAME_PRESS_MS = 10_000;
const unanswered = new WeakMap();

const SOON_MS = 3000; // Most signers have answered by then.
const listeners = new Set();
let waiting = 0;

const tell = () => listeners.forEach((listener) => listener(waiting > 0));

/** `listener(true)` once something takes long, `listener(false)` when nothing does. */
export function onSignerWait(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Passes the answer on. */
async function noteWait(answer) {
  let isNoted = false;
  const timer = setTimeout(() => {
    isNoted = true;
    waiting += 1;
    tell();
  }, SOON_MS);
  try {
    return await answer;
  } finally {
    clearTimeout(timer);
    if (isNoted) {
      waiting -= 1;
      tell();
    }
  }
}

/**
 * For what the signer's owner may have to confirm: time for it, and one question.
 * Work in the background brings its own, shorter limit, and nothing is said.
 *
 * @param {{ sendRpc: Function }} client
 */
export async function askPerson(client, method, params, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : PERSON_TIMEOUT_MS;
  const answer = client.sendRpc(method, params, { ...options, timeoutMs, asksOnce: true });
  return timeoutMs < PERSON_TIMEOUT_MS ? answer : noteWait(answer);
}

/**
 * Whoever saves tries one way of encrypting after the other. When the first
 * question got no answer, the next ones for the same press aren't asked.
 */
export async function askToEncrypt(client, method, params, options) {
  const last = unanswered.get(client);
  if (last?.press === pressCount() && Date.now() - last.at < SAME_PRESS_MS) {
    throw last.error;
  }
  try {
    return await askPerson(client, method, params, options);
  } catch (error) {
    if (error?.code === "nip46-timeout") {
      unanswered.set(client, { press: pressCount(), at: Date.now(), error });
    }
    throw error;
  }
}
