import { devLogger as defaultDevLogger, userLogger as defaultUserLogger } from "./utils/logger.js";
import { FEED_TYPES, FEATURE_TRENDING_FEED } from "./constants.js";

const LEGACY_DOCS_VIEWS = {
  about: "about",
  "community-guidelines": "community-guidelines",
  "getting-started": "getting-started",
  "upload-content": "upload-content",
  roadmap: "roadmap",
  links: "links"
};

const createLoggerFacade = (logger, fallback) => {
  if (logger && typeof logger === "object") {
    return {
      log: typeof logger.log === "function" ? logger.log.bind(logger) : fallback.log,
      warn:
        typeof logger.warn === "function" ? logger.warn.bind(logger) : fallback.warn,
      error:
        typeof logger.error === "function"
          ? logger.error.bind(logger)
          : fallback.error,
    };
  }

  return fallback;
};

const noopLogger = {
  log() {},
  warn() {},
  error() {},
};

// These show a list of videos, and say themselves that they are fetching it.
const LIST_VIEWS = new Set([
  FEED_TYPES.RECENT,
  FEED_TYPES.FOR_YOU,
  FEED_TYPES.KIDS,
  FEED_TYPES.EXPLORE,
  FEED_TYPES.TRENDING,
  FEED_TYPES.MOST_ZAPPED,
]);

/**
 * @param {object} options
 * @param {() => Promise} options.getApplicationReady the whole start is done
 * @param {() => Promise} [options.getPageReady] a view may be shown, without its videos
 * @param {() => Promise} [options.getListsReady] the lists of videos may begin
 */
export function createHashChangeHandler({
  getApplication,
  getApplicationReady,
  getPageReady,
  getListsReady,
  loadView,
  viewInitRegistry,
  devLogger = defaultDevLogger,
  userLogger = defaultUserLogger,
} = {}) {
  const devLog = createLoggerFacade(devLogger, noopLogger);
  const userLog = createLoggerFacade(userLogger, noopLogger);
  let currentViewName = null;
  // A list view that stands there and still waits for its videos.
  let waitingViewName = null;
  let waitingViewLoad = null;
  let latest = 0;

  const getReadyPromise = () => {
    if (typeof getApplicationReady === "function") {
      return getApplicationReady();
    }
    return Promise.resolve();
  };

  const resolveIsLoggedIn = () => {
    if (typeof getApplication !== "function") {
      return false;
    }
    const app = getApplication();
    if (!app || typeof app.isUserLoggedIn !== "function") {
      return false;
    }
    return Boolean(app.isUserLoggedIn());
  };

  // While the page starts, a saved account counts: it is about to be signed in.
  const defaultView = ({ starting = false } = {}) =>
    resolveIsLoggedIn() || (starting && getApplication?.()?.activeProfilePubkey)
      ? FEED_TYPES.FOR_YOU
      : FEATURE_TRENDING_FEED
      ? FEED_TYPES.TRENDING
      : FEED_TYPES.RECENT;

  const viewInHash = () => (window.location?.hash || "").match(/^#view=([^&]+)/)?.[1];

  const showWaitingView = async () => {
    await getPageReady();
    const viewName = viewInHash() || defaultView({ starting: true });
    if (LIST_VIEWS.has(viewName) && viewName !== waitingViewName && viewName !== currentViewName) {
      waitingViewName = viewName;
      currentViewName = null;
      waitingViewLoad = loadView(`views/${viewName}.html`);
    }
    if (viewName === waitingViewName) {
      await waitingViewLoad; // Whoever asks for it a second time waits for it too.
    }
    return LIST_VIEWS.has(viewName);
  };

  const showView = async (viewName) => {
    if (waitingViewName !== viewName) {
      await loadView(`views/${viewName}.html`);
    }
    waitingViewName = null;
    currentViewName = viewName;
  };

  return async function handleHashChange() {
    const currentHash =
      typeof window !== "undefined" && window.location
        ? window.location.hash
        : undefined;
    devLog.log("handleHashChange called, current hash =", currentHash);

    const own = (latest += 1);
    try {
      const isList = getPageReady ? await showWaitingView() : false;
      await (isList && getListsReady ? getListsReady() : getReadyPromise());
    } catch (error) {
      userLog.warn(
        "Proceeding with hash handling despite application initialization failure:",
        error,
      );
    }

    if (own !== latest) {
      return; // Another view was chosen meanwhile, and that one goes on.
    }

    const hash =
      typeof window !== "undefined" && window.location && window.location.hash
        ? window.location.hash
        : "";
    if (hash === `#${FEED_TYPES.KIDS}`) {
      window.location.hash = `#view=${FEED_TYPES.KIDS}`;
      return;
    }
    const match = hash.match(/^#view=([^&]+)/);

    try {
      if (!match || !match[1]) {
        // Logged in → personalized For You; logged out → Trending (the best
        // not-personalized landing), falling back to Recent if Trending is off.
        const defaultViewName = defaultView();

        if (defaultViewName === currentViewName) {
          return;
        }

        await showView(defaultViewName);

        const initFn = viewInitRegistry?.[defaultViewName];
        if (typeof initFn === "function") {
          await initFn();
        }
        return;
      }

      const viewName = match[1];

      if (Object.prototype.hasOwnProperty.call(LEGACY_DOCS_VIEWS, viewName)) {
        const docSlug = LEGACY_DOCS_VIEWS[viewName];
        window.location.hash = `#view=docs&doc=${docSlug}`;
        return;
      }

      if (viewName === currentViewName) {
        return;
      }

      if (typeof viewName === "string" && viewName.toLowerCase() === FEED_TYPES.HISTORY) {
      }
      await showView(viewName);

      const initFn = viewInitRegistry?.[viewName];
      if (typeof initFn === "function") {
        await initFn();
      }
    } catch (error) {
      userLog.error("Failed to handle hash change:", error);
    }
  };
}
