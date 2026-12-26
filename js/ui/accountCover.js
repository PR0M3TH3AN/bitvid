// js/ui/accountCover.js
//
// Covers what belongs to the signed-in account while BitLogin is locked, and
// nothing else. It only hides: what was typed stays typed, and what is running
// goes on. Videos and lists that anybody may see stay as they are.

export const LOCKED_TEXT = "BitLogin is locked. Unlock it to go on.";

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

export function createAccountCover(doc) {
  const Observer = doc.defaultView?.MutationObserver;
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

  const buildCover = (host, closeWindow) => {
    const cover = doc.createElement("div");
    cover.className = "account-cover";
    cover.setAttribute("role", "group");
    cover.setAttribute("aria-label", LOCKED_TEXT);
    const text = doc.createElement("p");
    text.className = "account-cover__text";
    text.textContent = LOCKED_TEXT;
    const buttons = doc.createElement("div");
    buttons.className = "account-cover__buttons";
    buttons.append(
      button("btn", "Unlock", () => handlers?.onUnlock?.()),
      button("btn-ghost", "Sign out", () => handlers?.onSignOut?.()),
    );
    if (closeWindow) {
      buttons.append(button("btn-ghost", "Close", closeWindow));
    }
    cover.append(text, buttons);
    return cover;
  };

  const coverHost = (host, closeWindow = null) => {
    let entry = covers.get(host);
    if (!entry) {
      entry = {
        cover: buildCover(host, closeWindow),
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
    for (const id of ACCOUNT_WINDOWS) {
      const root = doc.getElementById(id);
      const panel = root?.querySelector(PANEL);
      if (panel) {
        coverHost(panel, () => root.querySelector(".modal-close")?.click());
      }
    }
    const view = doc.getElementById("viewContainer");
    if (view && showsAccountView(doc)) {
      coverHost(view);
    } else if (view) {
      uncoverHost(view);
    }
  };

  return {
    isShown: () => Boolean(handlers),

    show(nextHandlers) {
      handlers = nextHandlers || {};
      apply();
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
      observers.forEach((observer) => observer.disconnect());
      observers = [];
      Array.from(covers.keys()).forEach(uncoverHost);
      uncoverPicture();
    },
  };
}
