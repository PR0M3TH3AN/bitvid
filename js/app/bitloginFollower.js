// js/app/bitloginFollower.js
//
// BitLogin's form stays on the page after a sign-in, and in it a person can
// sign out, lock it, unlock it or go on to another account of theirs. The page
// follows:
//   signed out       -> as with bitvid's own "Sign out"
//   locked           -> the account's things are covered, nothing is cleared
//   unlocked         -> they are uncovered, and what waited goes on
//   another account  -> the first one is signed out, then the next signed in
// Somebody who signed in to bitvid in another way isn't touched by any of it.

import { LOCKED_TEXT } from "../ui/accountCover.js";

export const SIGNED_OUT_TEXT = "You're signed out of BitLogin.";
export const WRONG_TRIES_TEXT = "BitLogin signed you out after too many wrong tries.";
// The form tells the page nothing then, but shows a sentence that begins so.
export const WRONG_TRIES_SIGN = "Too many wrong tries";

const LOOK_AGAIN_MS = 1000;
const START_LOOK_MS = 250;
const START_LOOKS = 120;

/**
 * @param {object} deps
 * @param {HTMLElement} deps.widget - the <bitlogin-auth> element.
 * @param {() => string} deps.activePubkey - who is signed in to bitvid, or "".
 * @param {(pubkey: string) => boolean} deps.cameWithBitlogin - did this account
 *   sign in here through BitLogin?
 * @param {(event: Event) => Promise<string>} deps.verify - the account a
 *   "bitlogin-login" is really about, or "".
 * @param {(pubkey: string, onSignWaits: Function) => object} deps.createSigner
 * @param {(session: object) => Promise<boolean>} deps.signIn - false when bitvid
 *   didn't take the account.
 * @param {(session: object|null) => void} deps.keepForLater - a BitLogin account
 *   that is there but not in use.
 * @param {(options: { feed: "later"|"skip" }) => Promise<void>} deps.signOut
 * @param {{ show: Function, hide: Function }} deps.cover
 * @param {{ show: Function, hide: Function }} deps.notice
 * @param {{ isOpen: Function, open: Function, close: Function }} deps.signInWindow
 */
export function createBitloginFollower({
  widget,
  activePubkey,
  cameWithBitlogin,
  verify,
  createSigner,
  signIn,
  keepForLater,
  signOut,
  cover,
  notice,
  signInWindow,
  log = () => {},
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  // What BitLogin gave this page last: { pubkey, signer }.
  let session = null;
  // Whose things are covered.
  let lockedPubkey = "";
  let signInsWaiting = 0;
  let jobs = Promise.resolve();

  // One after the other, in the order they were reported.
  const enqueue = (job) => {
    jobs = jobs.then(job).catch(log);
    return jobs;
  };

  const isSignedInWithBitlogin = (pubkey) =>
    Boolean(pubkey) && activePubkey() === pubkey && cameWithBitlogin(pubkey);

  const dropSession = () => {
    session?.signer.release();
    session = null;
    keepForLater(null);
  };

  const uncover = () => {
    lockedPubkey = "";
    cover.hide();
    notice.hide();
  };

  const signOutHere = async ({ feed }) => {
    dropSession();
    // What is on the page goes before anything is waited for, and only then the
    // cover.
    const done = signOut({ feed });
    uncover();
    await done;
  };

  const followSignOut = async (text = SIGNED_OUT_TEXT) => {
    const nextOneIsComing = signInsWaiting > 0;
    const done = signOutHere({ feed: nextOneIsComing ? "skip" : "later" });
    if (!nextOneIsComing) {
      notice.show(text, {
        button: "Sign in",
        onPress: signInWindow.open,
      });
    }
    await done;
  };

  // A lock can also end without a word: too many wrong tries, and BitLogin has
  // forgotten the account.
  const watchLock = async (pubkey) => {
    while (lockedPubkey === pubkey) {
      await wait(LOOK_AGAIN_MS);
      if (lockedPubkey !== pubkey) {
        return;
      }
      if (activePubkey() !== pubkey) {
        // Signed in another way meanwhile, or signed out.
        dropSession();
        uncover();
        return;
      }
      if (
        typeof widget.screen === "string" &&
        widget.screen !== "unlock" &&
        !widget.lock?.locked &&
        !signInsWaiting
      ) {
        await enqueue(async () => {
          if (lockedPubkey === pubkey && !signInsWaiting) {
            const said = String(widget.errorMessage || "");
            await followSignOut(
              said.startsWith(WRONG_TRIES_SIGN) ? WRONG_TRIES_TEXT : SIGNED_OUT_TEXT,
            );
          }
        });
        return;
      }
    }
  };

  const coverAccount = (pubkey) => {
    if (lockedPubkey === pubkey) {
      return;
    }
    lockedPubkey = pubkey;
    cover.show({
      onUnlock: signInWindow.open,
      // Escape on the unlock form takes only that away.
      onEscape: () => {
        if (signInWindow.isOpen()) {
          signInWindow.close();
        }
      },
      onSignOut: () => {
        void enqueue(async () => {
          if (lockedPubkey !== pubkey) {
            return;
          }
          await signOutHere({ feed: "later" });
          await widget.logout?.();
        });
      },
    });
    void watchLock(pubkey);
  };

  const onLogout = (event) => {
    const ended = session;
    // At once: nothing may be signed for this account by the next one.
    ended?.signer.pause();
    // The form says "locked" itself, or shows it as soon as this event is over.
    const isLock = Promise.resolve().then(
      () => event?.detail?.locked === true || widget.screen === "unlock",
    );
    return enqueue(async () => {
      const locked = await isLock;
      if (ended && ended !== session) {
        ended.signer.release();
        return;
      }
      const pubkey = ended ? ended.pubkey : activePubkey();
      if (ended?.signer.isReleased() || !isSignedInWithBitlogin(pubkey)) {
        dropSession();
        return;
      }
      if (locked) {
        coverAccount(pubkey);
        return;
      }
      await followSignOut();
    });
  };

  const onLogin = (event) => {
    signInsWaiting += 1;
    const verified = Promise.resolve(verify(event));
    return enqueue(async () => {
      let pubkey = "";
      try {
        pubkey = await verified;
      } finally {
        signInsWaiting -= 1;
      }
      if (!pubkey) {
        return;
      }

      const here = activePubkey();
      const isSame = here === pubkey && isSignedInWithBitlogin(pubkey);
      if (isSame && session?.pubkey === pubkey && !session.signer.isReleased()) {
        // Unlocked, or told twice.
        uncover();
        session.signer.resume();
        signInWindow.close();
        return;
      }

      const createSession = () => {
        const next = { pubkey, signer: null };
        next.signer = createSigner(pubkey, () => {
          if (lockedPubkey) {
            notice.show(LOCKED_TEXT, {
              button: "Unlock",
              onPress: signInWindow.open,
            });
          }
        });
        return next;
      };

      if (here && !cameWithBitlogin(here) && !signInWindow.isOpen()) {
        // The form only remembered somebody from the last visit. Whoever is
        // signed in stays; this account can still be chosen in the profile.
        dropSession();
        session = createSession();
        keepForLater(session);
        return;
      }
      if (here && here !== pubkey && cameWithBitlogin(here)) {
        await signOutHere({ feed: "skip" });
      }

      dropSession();
      const next = createSession();
      session = next;
      const isIn = await signIn(next);
      if (!isIn) {
        dropSession();
        uncover();
        await widget.logout?.();
        return;
      }
      uncover();
      signInWindow.close();
    });
  };

  // bitvid signs the last account in by itself when the page opens. If BitLogin
  // is locked then, no event says so.
  const lookAtStart = async () => {
    for (let looks = 0; looks < START_LOOKS; looks += 1) {
      if (session || signInsWaiting || (widget.lock && !widget.lock.locked)) {
        return;
      }
      const here = activePubkey();
      if (widget.lock?.locked && here) {
        const kept = Array.isArray(widget.accounts) ? widget.accounts : [];
        if (
          cameWithBitlogin(here) &&
          (!kept.length || kept.some((account) => account?.pubkey === here))
        ) {
          coverAccount(here);
        }
        return;
      }
      await wait(START_LOOK_MS);
    }
  };

  return { onLogin, onLogout, lookAtStart };
}
