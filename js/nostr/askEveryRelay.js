// Asks each relay by itself and says which of them really answered.
//
// The usual reads give back an empty list both for "I hold nothing" and for
// "I couldn't be reached". That is fine for showing things, but not before a
// save: a list that is saved replaces the one the relays hold.

const ANSWER_TIMEOUT_MS = 8000;
// Once one relay has given something, the others get this much longer.
const AFTER_FIRST_FIND_MS = 1500;
// So many at the same time (docs/lessons/nip07-signer-reliability.md).
const AT_ONCE = 8;

function askRelay(pool, url, filters, { timeoutMs, running, onFound }) {
  return new Promise((resolve) => {
    const events = [];
    let subscription = null;
    let done = false;
    const finish = (answered) => {
      if (done) {
        return;
      }
      done = true;
      running.delete(hurry);
      clearTimeout(timer);
      try {
        subscription?.close?.();
      } catch {
        // The connection is gone already.
      }
      resolve({ url, answered, events });
    };
    let timer = setTimeout(() => finish(false), timeoutMs);
    const hurry = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(false), AFTER_FIRST_FIND_MS);
    };
    running.add(hurry);

    Promise.resolve()
      .then(() => pool.ensureRelay(url))
      .then((relay) => {
        if (done) {
          return;
        }
        subscription = relay.subscribe(filters, {
          onevent: (event) => {
            if (done || !event) {
              return;
            }
            events.push(event);
            onFound(event);
          },
          oneose: () => finish(true),
          onclose: () => finish(false),
          // The library ends a silent request by itself with the same signal as
          // a real end. Ours comes first, so a silent relay stays "no answer".
          eoseTimeout: timeoutMs * 2,
        });
        if (done) {
          subscription?.close?.();
        }
      })
      .catch(() => finish(false));
  });
}

/** The ones that are connected already come first: they don't keep others waiting. */
function connectedFirst(pool, relays) {
  const bare = (url) => String(url).replace(/\/+$/, "");
  let connected = new Set();
  try {
    connected = new Set(
      [...(pool.listConnectionStatus?.() || [])].filter(([, isOpen]) => isOpen).map(([url]) => bare(url)),
    );
  } catch {
    // Then in the order they came.
  }
  const isOpen = (index) => connected.has(bare(relays[index]));
  return [...relays.keys()].sort((a, b) => isOpen(b) - isOpen(a));
}

/**
 * Asks eight at a time. Each relay has its own time, from when it is asked.
 * @returns {Promise<Array<{url: string, answered: boolean, events: object[]}>>}
 *   One entry per relay. `answered` is true only after the relay's own end of
 *   list; a refusal, a closed connection and silence are all false.
 */
export async function askEveryRelay(
  pool,
  relays,
  filters,
  { timeoutMs = ANSWER_TIMEOUT_MS, isFind = () => true } = {},
) {
  if (typeof pool?.ensureRelay !== "function") {
    return relays.map((url) => ({ url, answered: false, events: [] }));
  }
  const running = new Set();
  let isFound = false;
  const onFound = (event) => {
    if (!isFound && isFind(event)) {
      isFound = true;
      running.forEach((hurry) => hurry());
    }
  };
  const answers = [];
  const waiting = connectedFirst(pool, relays);
  const askNext = async () => {
    while (waiting.length) {
      const index = waiting.shift();
      answers[index] = await askRelay(pool, relays[index], filters, {
        timeoutMs: isFound ? Math.min(timeoutMs, AFTER_FIRST_FIND_MS) : timeoutMs,
        running,
        onFound,
      });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, askNext));
  return answers;
}
