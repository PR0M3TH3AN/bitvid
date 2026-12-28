// js/nostr/listPages.js
//
// A relay gives the newest entries first, and only so many at once. This asks on
// for older ones until nothing new comes.

const MOST_MS = 45_000;

/**
 * @param {(filter: object) => Promise<object[]>} list - asks one relay.
 * @param {object} filter
 * @param {object} [options]
 * @param {number} [options.mostPages]
 * @returns {Promise<object[]>} the entries, each one once.
 */
export async function listPages(list, filter, { mostPages = 1 } = {}) {
  const held = new Map();
  const end = Date.now() + MOST_MS;
  let next = filter;
  for (let page = 0; page < mostPages && Date.now() < end; page += 1) {
    const events = (await list(next)) || [];
    const more = events.filter((event) => event?.id && !held.has(event.id));
    if (!more.length) {
      break;
    }
    more.forEach((event) => held.set(event.id, event));
    next = { ...filter, until: Math.min(...more.map((event) => event.created_at)) };
  }
  return [...held.values()];
}
