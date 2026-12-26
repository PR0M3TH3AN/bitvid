// js/ui/bitloginModalIntegration.js
//
// Wires the permanent <bitlogin-auth id="bitloginWidget"> element -- declared
// once, statically, in components/login-modal.html, never written by an
// innerHTML re-render -- into the exact same session-establishment path every
// other sign-in method uses (AuthService.requestLogin -> handleAuthLogin).
// BitLogin isn't a single button-click-then-await-a-promise flow like the
// other providers, it's a whole multi-screen sign-in/create/recover UI, so it
// gets its own widget in the modal instead of a grid button (see
// providersForModal in js/services/authProviders/index.js) and its own small
// integration module here rather than special-casing LoginModalController.
import { devLogger, userLogger } from "../utils/logger.js";
import { closeStaticModal } from "./components/staticModalAccessibility.js";
import { setModalState as setGlobalModalState } from "../state/appState.js";
import { createBitloginAdapter } from "../nostr/adapters/bitloginAdapter.js";
import { setPendingBitloginResult } from "../services/authProviders/bitlogin.js";
import bitloginProvider from "../services/authProviders/bitlogin.js";
import { FEATURE_BITLOGIN, FEED_TYPES } from "../constants.js";
import { createBitloginFollower } from "../app/bitloginFollower.js";
import {
  closeAccountWindows,
  createAccountCover,
  showsAccountView,
} from "./accountCover.js";
import { createAccountNotice } from "./accountNotice.js";
import { getHashViewName, setHashView } from "../hashView.js";

// Vendored, pinned BitLogin widget bundle (scripts/build-bitlogin-widget.mjs).
// Lazy-imported so its ~350KB never weighs on the main bundle for visitors who
// never open the login modal, mirroring the existing Bitcoin Connect vendor
// step (js/ui/profileModal/ProfileWalletController.js). A plain dynamic
// import is enough: the bundle's only job is the customElements.define("bitlogin-auth")
// side effect, which retroactively upgrades the already-present <bitlogin-auth>
// tag in the modal's static HTML once it resolves.
const BITLOGIN_WIDGET_BUNDLE_URL = "../../vendor/bitlogin/bitlogin.js";
const PUBKEY_PATTERN = /^[0-9a-f]{64}$/i;

const normalizePubkey = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

let widgetLoadPromise = null;

function loadBitloginWidgetOnce() {
  if (!widgetLoadPromise) {
    widgetLoadPromise = import(BITLOGIN_WIDGET_BUNDLE_URL).catch((error) => {
      widgetLoadPromise = null;
      throw error;
    });
  }
  return widgetLoadPromise;
}

function closeLoginModal() {
  const modal = document.getElementById("loginModal");
  if (modal && closeStaticModal(modal)) {
    setGlobalModalState("login", false);
  }
}

function isHtmlElement(value, documentRef = document) {
  const HTMLElementConstructor =
    documentRef?.defaultView?.HTMLElement || globalThis.HTMLElement;
  return typeof HTMLElementConstructor === "function"
    ? value instanceof HTMLElementConstructor
    : Boolean(value && value.nodeType === 1);
}

// Cheap insurance against wireBitloginLogin() ever running twice for the same
// element (e.g. a future bootstrap change that calls it more than once): the
// same <bitlogin-auth> instance should only ever get one "bitlogin-login"
// listener, since two would each race the shared, single-read `pendingResult`
// and each independently call requestLogin() for one real sign-in.
const wiredWidgets = new WeakSet();

/**
 * A CustomEvent's detail is not an authentication boundary: any same-origin
 * script can dispatch one. Re-read the key from the widget's crypto worker and
 * require it to match before BitVid adopts the identity or its signer.
 */
export async function resolveVerifiedBitloginPubkey(widget, claimedPubkey) {
  const claimed = typeof claimedPubkey === "string" ? claimedPubkey.trim() : "";
  if (!PUBKEY_PATTERN.test(claimed) || typeof widget?.getPublicKey !== "function") {
    return "";
  }
  try {
    const actual = await widget.getPublicKey();
    const normalizedActual = typeof actual === "string" ? actual.trim() : "";
    if (!PUBKEY_PATTERN.test(normalizedActual) || normalizedActual.toLowerCase() !== claimed.toLowerCase()) {
      return "";
    }
    return normalizedActual.toLowerCase();
  } catch (error) {
    devLogger.warn("[BitLogin] Unable to verify the widget signer:", error);
    return "";
  }
}

function attachWidget(app, widget) {
  const mount = document.getElementById("bitloginMount");
  if (!FEATURE_BITLOGIN) {
    // Unstable-branch experiment (AGENTS.md §1, config/instance-config.js) --
    // leave the permanent, statically-declared markup in place but never load
    // the vendored bundle or show the (otherwise-empty, unupgraded) element.
    if (isHtmlElement(mount)) {
      mount.hidden = true;
    }
    return;
  }
  if (isHtmlElement(mount)) {
    mount.hidden = false;
  }

  if (wiredWidgets.has(widget)) {
    return;
  }
  wiredWidgets.add(widget);

  loadBitloginWidgetOnce().catch((error) => {
    devLogger.warn("[BitLogin] Failed to load the widget bundle:", error);
  });

  const follower = createFollower(app, widget);
  widget.addEventListener("bitlogin-login", follower.onLogin);
  widget.addEventListener("bitlogin-logout", follower.onLogout);
  void follower.lookAtStart();
}

function createFollower(app, widget) {
  const doc = widget.ownerDocument || document;
  let viewToReopen = "";

  return createBitloginFollower({
    widget,
    activePubkey: () => normalizePubkey(app.pubkey),
    cameWithBitlogin: (pubkey) =>
      (app.authService.cloneSavedProfiles?.() || []).some(
        (entry) =>
          normalizePubkey(entry?.pubkey) === pubkey &&
          entry.providerId === bitloginProvider.id,
      ),
    verify: async (event) => {
      const claimedPubkey =
        typeof event?.detail?.publicKey === "string"
          ? event.detail.publicKey.trim()
          : "";
      const pubkey = await resolveVerifiedBitloginPubkey(widget, claimedPubkey);
      if (!pubkey) {
        userLogger.warn("[BitLogin] Ignored an unverifiable login event.");
      }
      return pubkey;
    },
    createSigner: (pubkey, onSignWaits) =>
      createBitloginAdapter(widget, pubkey, { onSignWaits }),
    signIn: async (session) => {
      const reopen = viewToReopen;
      viewToReopen = "";
      const isIn = await signInWith(app, session);
      if (isIn && reopen) {
        setHashView(reopen, { preserveVideoParam: true });
      }
      return isIn;
    },
    // The profile's list of accounts signs in with this one, if asked to.
    keepForLater: setPendingBitloginResult,
    signOut: async ({ feed }) => {
      if (feed === "skip" && showsAccountView(doc)) {
        viewToReopen = getHashViewName() || FEED_TYPES.FOR_YOU;
      }
      const done = app.requestLogout({ feed });
      closeAccountWindows(doc);
      await done;
    },
    cover: createAccountCover(doc, (windowId) =>
      windowId === "uploadModal"
        ? app.uploadModal
        : windowId === "editVideoModal"
        ? app.editModal
        : null,
    ),
    notice: createAccountNotice(doc),
    signInWindow: {
      isOpen: () => {
        const modal = doc.getElementById("loginModal");
        return Boolean(modal) && !modal.classList.contains("hidden");
      },
      open: () => app.loginModalController?.openModal?.({}),
      close: closeLoginModal,
    },
    log: (error) => devLogger.warn("[BitLogin] Couldn't follow a change:", error),
  });
}

async function signInWith(app, session) {
  setPendingBitloginResult(session);
  try {
    await app.authService.requestLogin({ providerId: bitloginProvider.id });
    return true;
  } catch (error) {
    // bitvid rejecting the sign-in (e.g. the access-control check) leaves the
    // widget itself still showing its own "Signed in" screen -- BitLogin
    // succeeded on its own terms, bitvid just didn't accept the identity. The
    // follower resets the widget; here the real reason goes through the same
    // error-banner path every other sign-in method uses (devLogger.warn is a
    // silent no-op outside dev mode -- see IS_DEV_MODE in
    // config/instance-config.js -- so relying on it here meant a rejected user
    // saw no feedback at all).
    userLogger.warn("[BitLogin] Sign-in failed to apply:", error);
    try {
      await app.handleLoginModalError?.({ error, provider: bitloginProvider });
    } catch (handlerError) {
      devLogger.warn("[BitLogin] handleLoginModalError threw:", handlerError);
    }
    return false;
  }
}

/**
 * Call once during app bootstrap, after `app.authService` exists. The login
 * modal's HTML (including the permanent #bitloginWidget element) loads
 * asynchronously (js/index.js bootstrapInterface()) and isn't guaranteed to be
 * in the DOM yet at this point, so this waits for it rather than requiring a
 * specific call order between the two.
 * @param {{ authService: { requestLogin: Function } }} app
 */
export function wireBitloginLogin(app) {
  if (!app?.authService || typeof document === "undefined") {
    return;
  }

  const documentRef = document;
  const existing = documentRef.getElementById("bitloginWidget");
  if (isHtmlElement(existing, documentRef)) {
    attachWidget(app, existing);
    return;
  }

  const Observer =
    documentRef.defaultView?.MutationObserver || globalThis.MutationObserver;
  if (typeof Observer !== "function" || !documentRef.body) {
    return;
  }

  const observer = new Observer(() => {
    const widget = documentRef.getElementById("bitloginWidget");
    if (isHtmlElement(widget, documentRef)) {
      observer.disconnect();
      attachWidget(app, widget);
    }
  });
  observer.observe(documentRef.body, { childList: true, subtree: true });
}
