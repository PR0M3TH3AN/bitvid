// How long a first visit waits before the page says that it is loading.
const SAY_LOADING_AFTER_MS = 4000;

/**
 * On a first visit the list waits for the lists of approved and blocked accounts.
 * Says "Loading videos…" once that takes long.
 * Returns what ends it; the line goes only if it was shown.
 */
export function sayLoadingWhenSlow(showStatus) {
  let said = false;
  const timer = setTimeout(() => {
    said = true;
    showStatus("Loading videos…");
  }, SAY_LOADING_AFTER_MS);
  return () => {
    clearTimeout(timer);
    if (said) {
      showStatus(null);
    }
  };
}
