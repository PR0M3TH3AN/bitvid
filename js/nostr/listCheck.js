// js/nostr/listCheck.js

import { isDeletion } from "./deletions.js";

/**
 * Lists decide what is shown and where things are sent, and a person's own ones
 * are saved again. So they are checked before anything reads them, and profiles
 * with them, and deletions, which decide what isn't shown. They are few.
 */
const CHECKED = new Set([
  0, // profiles
  3, // who somebody follows
  5, // deletion requests
  10002, // relays
  10050, // relays for messages
  10063, // file servers
  30000, // the admins' lists, community lists, subscriptions
  30002, // blocks, older form
  30005, // topics, older form
  30015, // topics
]);
const MUTE_LIST = 10000;

/**
 * Relays also send the mute lists of many other people at once. Those aren't
 * checked here, only the ones of accounts named with `add`.
 */
export function createListCheck({ verifyEvent, onDeletion = () => {} }) {
  const accounts = new Set();
  const refused = new Set(); // ids of which a copy didn't pass
  const heard = new WeakSet();
  const isGenuine = (event) => {
    try {
      return verifyEvent(event) === true;
    } catch (error) {
      return false;
    }
  };
  return {
    add: (pubkey) => accounts.add(pubkey),
    /** False for a list, profile or deletion that isn't its author's. Everything else passes. */
    passes: (event) => {
      const isGone = isDeletion(event);
      const needsCheck =
        isGone || CHECKED.has(event?.kind) || (event?.kind === MUTE_LIST && accounts.has(event.pubkey));
      if (needsCheck && !isGenuine(event)) {
        refused.add(event.id);
        return false;
      }
      if (isGone) {
        onDeletion(event);
      }
      return true;
    },
    /**
     * A question to several relays takes each id once, and counts it before the
     * copy is checked. An id with a refused copy may come again, so that another
     * relay's genuine one is still taken.
     */
    listenTo(relay) {
      if (!relay || heard.has(relay) || typeof relay.subscribe !== "function") {
        return relay;
      }
      heard.add(relay);
      const subscribe = relay.subscribe.bind(relay);
      relay.subscribe = (filters, params) => {
        const { alreadyHaveEvent } = params || {};
        return subscribe(
          filters,
          typeof alreadyHaveEvent === "function"
            ? { ...params, alreadyHaveEvent: (id) => alreadyHaveEvent(id) && !refused.has(id) }
            : params,
        );
      };
      return relay;
    },
  };
}
