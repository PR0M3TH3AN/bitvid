// js/app/openListsEarly.js

const LISTS_WAIT_MS = 5000;

/**
 * Lets the lists of videos begin before every relay has answered.
 *
 * The admins' lists come first: from this browser, or on a first visit from a
 * relay that has them. If nobody has answered with them after five seconds, the
 * videos come anyway, bitvid goes on asking, and what turns out to be blocked goes.
 * For somebody who is signed in and has lists of their own nothing is opened here:
 * the lists begin when the whole start is done.
 *
 * @returns {Promise<boolean>} True once the lists of videos may begin.
 */
export async function openListsEarly(app, { poolReady, accessControl, dialogs, waitMs = LISTS_WAIT_MS }) {
  const signedIn = () => Boolean(app.activeProfilePubkey || app.pubkey);
  if (signedIn()) {
    return false;
  }
  await poolReady;
  let timer;
  await Promise.race([
    accessControl.readFromHolder(),
    new Promise((resolve) => (timer = setTimeout(resolve, waitMs))),
  ]);
  clearTimeout(timer);
  await dialogs;
  if (signedIn()) {
    return false;
  }
  await app.prepareLists();
  return true;
}
