// What bitvid says and does when the list of subscriptions couldn't be read.
// The list is still on the relays: never show it as empty, and never publish a
// new one over it.

export const NOT_LOADED_MESSAGE =
  "Couldn't get your subscriptions. They aren't lost.";

/** Throws unless the list was read, so that a change is made to the real one. */
export function assertListLoaded(loadResult) {
  if (loadResult?.ok !== false) {
    return;
  }
  const error = new Error(`${NOT_LOADED_MESSAGE} Try again.`);
  error.code = "subscriptions-not-loaded";
  error.cause = loadResult.error || null;
  throw error;
}

export function renderNotLoaded(container, onTryAgain) {
  if (!container) return;
  const wrapper = document.createElement("div");
  wrapper.className = "flex flex-wrap items-center gap-3";
  wrapper.setAttribute("role", "status");
  const text = document.createElement("p");
  text.className = "text-muted-strong";
  text.textContent = NOT_LOADED_MESSAGE;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn-ghost";
  button.textContent = "Try again";
  button.addEventListener("click", onTryAgain, { once: true });
  wrapper.append(text, button);
  container.replaceChildren(wrapper);
}
