// js/ui/accountCover.js
//
// Covers what belongs to the signed-in account while BitLogin is locked, and
// nothing else. It only hides: what was typed stays typed, and what is running
// goes on. Videos and lists that anybody may see stay as they are.

export const LOCKED_TEXT = "BitLogin is locked. Unlock it to go on.";
export const UPLOAD_GOES_ON_TEXT = "Your upload goes on.";

const ACCOUNT_WINDOWS = [
  "profileModal",
  "uploadModal",
  "editVideoModal",
  "deleteVideoModal",
  "revertVideoModal",
  "shareNostrModal",
  "subscriptionHistoryModal",
  "dmSettingsModal",
  "storageCorsModal",
];
const PANEL = ".bv-modal__panel, .modal-sheet";
const LOOK_AT_UPLOADS_MS = 500;
const DEFAULT_PICTURE = "assets/svg/default-profile.svg";
const BEHIND = "is-behind-cover";

/** Does the page show one of the account's own lists (For You, …) right now? */
export function showsAccountView(doc) {
  return Boolean(doc?.querySelector?.("#viewContainer [data-account-view]"));
}

/**
 * Closes the account's windows the way their own × does. bitvid's own sign-out
 * is pressed in the profile window, which clears itself and stays open.
 */
export function closeAccountWindows(doc, { keepProfile = false } = {}) {
  for (const id of ACCOUNT_WINDOWS) {
    const root = doc?.getElementById?.(id);
    if (!root || root.classList.contains("hidden") || (keepProfile && id === "profileModal")) {
      continue;
    }
    root.querySelector(".modal-close")?.click();
  }
}

/**
 * @param {Document} doc
 * @param {(windowId: string) => { isUploading?: Function, putAway?: Function }|null} [windowOf]
 *   the object behind a window: whether an upload runs in it, and a way to put
 *   it away that keeps what is in it.
 */
export function createAccountCover(doc, windowOf = () => null) {
  const view = doc.defaultView;
  const Observer = view?.MutationObserver;
  let uploadTimer = null;
  const covers = new Map();
  let handlers = null;
  let observers = [];

  const button = (className, text, onPress) => {
    const element = doc.createElement("button");
    element.type = "button";
    element.className = `${className} account-press`;
    element.textContent = text;
    element.addEventListener("click", onPress);
    return element;
  };

  const isUploading = (id) => Boolean(windowOf(id)?.isUploading?.());

  // The cover hides that something is still running, so its words say it.
  const label = ({ windowId, closeButton, signOutButton, uploadText }) => {
    const anyUpload = ACCOUNT_WINDOWS.some(isUploading);
    uploadText.classList.toggle("hidden", !anyUpload);
    const signOut = anyUpload ? "Sign out and stop the upload" : "Sign out";
    if (signOutButton.textContent !== signOut) {
      signOutButton.textContent = signOut;
    }
    const text = isUploading(windowId) ? "Stop the upload" : "Close";
    if (closeButton && closeButton.textContent !== text) {
      closeButton.textContent = text;
      closeButton.dataset.variant = text === "Close" ? "" : "critical";
    }
  };
  // In the sign-in window only what unlocks: the rest is for somebody without an account here.
  const showUnlockOnly = (locked) => {
    const inSignIn = (name) => doc.querySelectorAll(`#loginModal [data-while-locked="${name}"]`);
    inSignIn("hide").forEach((element) => element.classList.toggle("hidden", locked));
    inSignIn("show").forEach((element) => element.classList.toggle("hidden", !locked));
    const uploads = locked && ACCOUNT_WINDOWS.some(isUploading);
    inSignIn("upload").forEach((element) => element.classList.toggle("hidden", !uploads));
  };

  const updateTexts = () => {
    covers.forEach(label);
    showUnlockOnly(true);
  };

  const closeWindow = (id) => {
    const behind = windowOf(id);
    if (behind?.putAway && !isUploading(id)) {
      behind.putAway();
      return;
    }
    doc.getElementById(id)?.querySelector(".modal-close")?.click();
  };

  const isOpen = (id) => {
    const root = doc.getElementById(id);
    return Boolean(root) && !root.classList.contains("hidden");
  };

  // Escape, or a press beside the window, would close it with everything in it,
  // and nobody could see what they lose.
  const onKeydown = (event) => {
    if (event.key === "Escape" && ACCOUNT_WINDOWS.some(isOpen)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      handlers?.onEscape?.();
    }
  };
  const onClick = (event) => {
    const isBeside = ACCOUNT_WINDOWS.some(
      (id) =>
        isOpen(id) &&
        doc.getElementById(id).contains(event.target) &&
        !event.target.closest?.(PANEL),
    );
    if (isBeside) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  const buildCover = (windowId) => {
    const cover = doc.createElement("div");
    cover.className = "account-cover";
    cover.setAttribute("role", "group");
    cover.setAttribute("aria-label", LOCKED_TEXT);
    const text = doc.createElement("p");
    text.className = "account-cover__text";
    text.textContent = LOCKED_TEXT;
    const uploadText = doc.createElement("p");
    uploadText.className = "account-cover__text";
    uploadText.textContent = UPLOAD_GOES_ON_TEXT;
    const signOutButton = button("btn-ghost", "Sign out", () => handlers?.onSignOut?.());
    const buttons = doc.createElement("div");
    buttons.className = "account-cover__buttons";
    buttons.append(
      button("btn", "Unlock", () => handlers?.onUnlock?.()),
      signOutButton,
    );
    let closeButton = null;
    if (windowId) {
      closeButton = button("btn-ghost", "", () => closeWindow(windowId));
      buttons.append(closeButton);
    }
    cover.append(text, uploadText, buttons);
    const parts = { cover, closeButton, signOutButton, uploadText, windowId };
    label(parts);
    return parts;
  };

  const coverHost = (host, windowId = "") => {
    let entry = covers.get(host);
    if (!entry) {
      entry = {
        ...buildCover(windowId),
        hidden: new Set(),
        focus: null,
        scrollTop: host.scrollTop,
      };
      host.scrollTop = 0;
      covers.set(host, entry);
      if (host.contains(doc.activeElement)) {
        entry.focus = doc.activeElement;
      }
    }
    for (const child of host.children) {
      if (child === entry.cover || entry.hidden.has(child)) {
        continue;
      }
      entry.hidden.add(child);
      child.classList.add(BEHIND);
      child.setAttribute("inert", "");
    }
    if (entry.cover.parentNode !== host) {
      host.append(entry.cover);
      host.classList.add("has-account-cover");
      if (entry.focus) {
        entry.cover.querySelector("button")?.focus();
      }
    }
  };

  const uncoverHost = (host) => {
    const entry = covers.get(host);
    if (!entry) {
      return;
    }
    covers.delete(host);
    entry.hidden.forEach((child) => {
      child.classList.remove(BEHIND);
      child.removeAttribute("inert");
    });
    entry.cover.remove();
    host.classList.remove("has-account-cover");
    host.scrollTop = entry.scrollTop;
    if (entry.focus?.isConnected) {
      entry.focus.focus();
    }
  };

  const coverPicture = () => {
    const picture = doc.getElementById("profileAvatar");
    if (!picture || doc.getElementById("profileAvatarLocked")) {
      return;
    }
    const plain = doc.createElement("img");
    plain.id = "profileAvatarLocked";
    plain.src = DEFAULT_PICTURE;
    plain.alt = "Profile";
    plain.className = picture.className;
    picture.classList.add("hidden");
    picture.before(plain);
    doc.getElementById("profileUnreadDot")?.classList.add(BEHIND);
  };

  const uncoverPicture = () => {
    doc.getElementById("profileAvatarLocked")?.remove();
    doc.getElementById("profileAvatar")?.classList.remove("hidden");
    doc.getElementById("profileUnreadDot")?.classList.remove(BEHIND);
  };

  const apply = () => {
    if (!handlers) {
      return;
    }
    coverPicture();
    showUnlockOnly(true);
    for (const id of ACCOUNT_WINDOWS) {
      const root = doc.getElementById(id);
      const panel = root?.querySelector(PANEL);
      if (panel) {
        coverHost(panel, id);
      }
    }
    const container = doc.getElementById("viewContainer");
    if (container && showsAccountView(doc)) {
      coverHost(container);
    } else if (container) {
      uncoverHost(container);
    }
  };

  return {
    isShown: () => Boolean(handlers),

    show(nextHandlers) {
      handlers = nextHandlers || {};
      apply();
      if (!uploadTimer && view) {
        uploadTimer = view.setInterval(updateTexts, LOOK_AT_UPLOADS_MS);
        view.addEventListener("keydown", onKeydown, true);
        view.addEventListener("click", onClick, true);
      }
      if (typeof Observer !== "function" || observers.length) {
        return;
      }
      // Windows and lists are fetched when they are first opened.
      for (const id of ["modalContainer", "viewContainer"]) {
        const parent = doc.getElementById(id);
        if (parent) {
          const observer = new Observer(apply);
          observer.observe(parent, { childList: true });
          observers.push(observer);
        }
      }
    },

    hide() {
      handlers = null;
      if (uploadTimer) {
        view.clearInterval(uploadTimer);
        uploadTimer = null;
        view.removeEventListener("keydown", onKeydown, true);
        view.removeEventListener("click", onClick, true);
      }
      observers.forEach((observer) => observer.disconnect());
      observers = [];
      Array.from(covers.keys()).forEach(uncoverHost);
      uncoverPicture();
      showUnlockOnly(false);
    },
  };
}
