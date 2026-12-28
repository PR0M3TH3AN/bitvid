// js/adminListWords.js
// What somebody who edits the site's lists reads before and after a press.

import accessControl from "./accessControl.js";
import { getCurrentUserNpub } from "./state/appState.js";

/** After "Hide this creator", which counts for the person alone. */
export const HIDDEN_FOR_YOU =
  "Hidden for you. You won't see this creator in lists, search or comments. To undo it, open \"Hidden\" in your profile.";

/** After "Mute this creator": the same for the person, but others can read it. */
export const MUTED_FOR_YOU =
  "Muted. You won't see this creator in lists, search or comments. Anyone can see whom you muted. To undo it, open \"Hidden\" in your profile.";

/** A button for the site's lists says beforehand when only the owner's press counts. */
export function describeListButton(text) {
  return accessControl.isSuperAdmin(getCurrentUserNpub()) ? text : `${text} (site owner only)`;
}

/**
 * What holds after a change that got through.
 *
 * @param {"whitelist"|"blacklist"} listType
 * @param {"add"|"remove"} action
 * @param {{wasApproved?: boolean, whitelistMode?: boolean}} [state]
 * @returns {string}
 */
export function describeListChange(listType, action, { wasApproved = false, whitelistMode = false } = {}) {
  if (listType === "whitelist") {
    return action === "add" ? "Added to the whitelist." : "Removed from the whitelist.";
  }
  if (action === "add") {
    return wasApproved
      ? "Blocked, and taken off the whitelist. Nothing of this account is shown here anymore."
      : "Blocked. Nothing of this account is shown here anymore.";
  }
  return whitelistMode
    ? "Unblocked, but not on the whitelist. Its videos stay hidden until you add it there."
    : "Unblocked. Its videos can be shown again.";
}

/**
 * Why a change to the site's lists didn't get through, or only in part.
 *
 * @param {string} code
 * @returns {string} Empty when there is nothing special to say.
 */
export function describeListProblem(code) {
  switch (code) {
    case "still-approved":
      return "Blocked, but the account is still on the whitelist: that change didn't get through. Remove it there too.";
    case "still-blocked":
      return "Still blocked: the change didn't get through. Please try again.";
    case "blocked":
      return "This account is blocked. Unblock it first, then add it to the whitelist.";
    case "not-counted":
      return "The site's list is unchanged. Please ask the site's owner to make this change.";
    case "lists-unread":
      return "Nothing was changed: the site's lists couldn't be read just now. Please try again.";
    default:
      return "";
  }
}
