// js/accessWords.js
// What an account reads that can't sign in here.

export const INVITE_ONLY_MESSAGE =
  "BitVid is invite-only for now. Ask for an invite below.";
const BLOCKED_MESSAGE = "Your account has been blocked on this platform.";
const LOCKDOWN_MESSAGE =
  "This site is temporarily locked down. Only administrators may sign in right now.";

/**
 * Why `control.canAccess(account)` said no. Someone who isn't on the list of
 * approved accounts is told how to get there; an invite helps nobody who is
 * blocked, or while only administrators may sign in.
 *
 * @param {object} control The access control that was asked.
 * @param {string} account Hex key or npub.
 * @returns {string}
 */
export function describeRefusal(control, account) {
  if (control?.isBlacklisted?.(account)) {
    return BLOCKED_MESSAGE;
  }
  return control?.isLockdownActive?.() ? LOCKDOWN_MESSAGE : INVITE_ONLY_MESSAGE;
}
