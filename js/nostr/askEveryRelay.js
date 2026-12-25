// Asks each relay by itself and says which of them really answered.
//
// The usual reads give back an empty list both for "I hold nothing" and for
// "I couldn't be reached". That is fine for showing things, but not before a
// save: a list that is saved replaces the one the relays hold.

const ANSWER_TIMEOUT_MS = 8000;
// Once one relay has given something, the others get this much longer.
const AFTER_FIRST_FIND_MS = 1500;

function askRelay(pool, url, filters, { timeoutMs, stop, onFound }) {
  return new Promise((resolve) => {
    const events = [];
    let subscription = null;
    let done = false;
    const finish = (answered) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      try {
        subscription?.close?.();
      } catch {
        // The connection is gone already.
      }
      resolve({ url, answered, events });
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    stop.then(() => finish(false));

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

/**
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
  let stopNow;
  let stopTimer = null;
  const stop = new Promise((resolve) => {
    stopNow = resolve;
  });
  const onFound = (event) => {
    if (!stopTimer && isFind(event)) {
      stopTimer = setTimeout(stopNow, AFTER_FIRST_FIND_MS);
    }
  };
  const answers = await Promise.all(
    relays.map((url) =>
      askRelay(pool, url, filters, { timeoutMs, stop, onFound }),
    ),
  );
  clearTimeout(stopTimer);
  return answers;
}
