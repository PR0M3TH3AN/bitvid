// Accounts this site hides from everybody: its own list of blocked accounts and
// the built-in one. Lists, search, comments and chats ask here, so nobody needs
// a copy of the site's list in a block list of their own.

import accessControl from "./accessControl.js";
import { isNeverShownAccount } from "./neverShown.js";

/** @param {string} pubkey The account's hex key. */
export function isHiddenBySite(pubkey) {
  return isNeverShownAccount(pubkey) || accessControl.isBlacklisted(pubkey);
}
