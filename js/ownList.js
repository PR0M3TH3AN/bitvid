// Keeps a person's own list (subscriptions, blocks, topics) from being saved
// over one that a relay still holds but didn't show us.
//
// A list on Nostr is replaced as a whole. So before the first save in a session
// every relay is asked, and "nothing there" counts only when all of them
// answered. A relay that stayed silent isn't written to until it has answered.
import { nostrClient } from "./nostrClientFacade.js";
import { relayManager } from "./relayManager.js";
import { sanitizeRelayList } from "./nostr/nip46Client.js";
import { DEFAULT_RELAY_URLS } from "./nostr/toolkit.js";
import { askEveryRelay } from "./nostr/askEveryRelay.js";
import { countSentThisVisit, wasSentThisVisit } from "./nostrPublish.js";
import { otherAccountIsWhy } from "./nostr/extensionAccount.js";
import { devLogger } from "./utils/logger.js";

const RELAY_LIST_KIND = 10002;
// This many relays have to answer, and hold nothing at all of an account, before
// it counts as new.
const RELAYS_TO_CALL_IT_NEW = 2;
const IS_IT_NEW_TIMEOUT_MS = 3000;
const STORAGE_PREFIX = "bitvid:list-waiting";

export const LIST_NOT_SAVED = "list-not-saved";
export const LIST_NOT_SAVED_MESSAGE = "Couldn't save that. Try again.";

export function listNotSavedError() {
  const error = new Error(LIST_NOT_SAVED_MESSAGE);
  error.code = LIST_NOT_SAVED;
  return error;
}

function relaysNamedIn(events) {
  const newest = events
    .filter((event) => event?.kind === RELAY_LIST_KIND)
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0];
  return (Array.isArray(newest?.tags) ? newest.tags : [])
    .filter((tag) => Array.isArray(tag) && tag[0] === "r")
    .map((tag) => tag[1]);
}

export class OwnList {
  /**
   * @param {string} name - short name, used for what is kept on the device.
   * @param {(pubkey: string) => object[]} filters - what to ask the relays for.
   * @param {(event: object) => boolean} matches - is this event such a list?
   */
  constructor({ name, filters, matches }) {
    this.name = name;
    this.filters = filters;
    this.matches = matches;
    this.settledFor = null;
    this.unread = false;
    this.settling = null;
    this.settlingAsks = false;
    this.joining = false;
    this.session = 0;
  }

  /** The newest list was read (or just saved): saving on top of it is safe. */
  confirm(pubkey) {
    this.settledFor = pubkey;
    this.unread = false;
  }

  /** There is a list that couldn't be read. Nothing is saved over it. */
  doubt() {
    this.settledFor = null;
    this.unread = true;
  }

  /** Another person, or nobody, is signed in from here on. */
  forget() {
    this.settledFor = null;
    this.unread = false;
    this.settling = null;
    this.session += 1;
  }

  async ask(pubkey, onlyRelays = null) {
    if (!nostrClient.pool && typeof nostrClient.ensurePool === "function") {
      await nostrClient.ensurePool().catch(() => null);
    }
    const isOurs = (event) =>
      event?.pubkey === pubkey && this.matches(event) === true;
    const askThese = (relays) =>
      askEveryRelay(
        nostrClient.pool,
        relays,
        [
          ...this.filters(pubkey),
          { kinds: [RELAY_LIST_KIND], authors: [pubkey], limit: 1 },
        ],
        { isFind: isOurs },
      );

    let relays = sanitizeRelayList(
      onlyRelays || [
        ...relayManager.getAllRelayUrls(),
        ...(nostrClient.relays || []),
        ...(nostrClient.writeRelays || []),
      ],
    );
    if (!relays.length) {
      relays = sanitizeRelayList(Array.from(DEFAULT_RELAY_URLS));
    }
    const answers = await askThese(relays);

    // The person's own relays may not be known yet. If one of these names
    // others, the list can be there.
    if (!onlyRelays && relayManager.getLastLoadSource?.() !== "event") {
      const named = relaysNamedIn(
        answers.flatMap(({ events }) => events).filter((e) => e.pubkey === pubkey),
      );
      const further = sanitizeRelayList(named).filter(
        (url) => !relays.includes(url),
      );
      if (further.length) {
        answers.push(...(await askThese(further)));
      }
    }

    const found = new Map();
    for (const { events } of answers) {
      events.filter(isOurs).forEach((event) => found.set(event.id, event));
    }
    return {
      events: Array.from(found.values()),
      silent: answers.filter((a) => !a.answered).map((a) => a.url),
      answered: answers.filter((a) => a.answered).map((a) => a.url),
    };
  }

  /**
   * Is this somebody who has never been here? Only when enough relays say they
   * hold nothing at all of the account, apart from what this visit sent.
   * A request of its own: a relay may refuse one that names no kinds, and that
   * mustn't cost us its answer about the list.
   */
  async isNew(pubkey, relays) {
    if (relays.length < RELAYS_TO_CALL_IT_NEW) {
      return false;
    }
    const isFromBefore = (event) =>
      event?.pubkey === pubkey && !wasSentThisVisit(event.id);
    const answers = await askEveryRelay(
      nostrClient.pool,
      relays,
      [{ authors: [pubkey], limit: countSentThisVisit() + 1 }],
      { isFind: isFromBefore, timeoutMs: IS_IT_NEW_TIMEOUT_MS },
    );
    return (
      answers.filter((a) => a.answered).length >= RELAYS_TO_CALL_IT_NEW &&
      !answers.some(({ events }) => events.some(isFromBefore))
    );
  }

  /**
   * Resolves once a change can be saved without replacing an unseen list.
   * Throws `list-not-saved` otherwise.
   * @param {object} how
   * @param {() => boolean} how.hasCopy - do we hold a list from an earlier visit?
   * @param {(events: object[]) => Promise<boolean>} how.read - take over the
   *   newest of these; false when it couldn't be read.
   * @param {(() => Promise<"again"|"start"|null>)|null} [how.question]
   */
  settle(pubkey, how) {
    if (this.settledFor === pubkey) {
      return Promise.resolve();
    }
    if (this.settling) {
      // One that runs in the background can't ask. Somebody who pressed can.
      return how.question && !this.settlingAsks
        ? this.settling.catch(() => this.settle(pubkey, how))
        : this.settling;
    }
    const settling = this.settleNow(pubkey, how).catch(async (error) => {
      // Somebody who pressed is told if their extension's account is the reason.
      throw (how.question && (await otherAccountIsWhy(pubkey))) || error;
    }).finally(() => {
      if (this.settling === settling) {
        this.settling = null;
      }
    });
    this.settling = settling;
    this.settlingAsks = Boolean(how.question);
    return settling;
  }

  async settleNow(pubkey, { hasCopy, read, question = null }) {
    const session = this.session;
    const stopIfChanged = () => {
      if (session !== this.session) {
        throw listNotSavedError();
      }
    };
    for (;;) {
      const answer = await this.ask(pubkey);
      stopIfChanged();
      if (answer.events.length) {
        const wasRead = await read(answer.events);
        stopIfChanged();
        if (!wasRead) {
          throw listNotSavedError();
        }
        break;
      }
      if (this.unread) {
        throw listNotSavedError();
      }
      if (!answer.silent.length) {
        break;
      }
      // Something was kept here from an earlier visit, so there was a list; or
      // nobody at all answered, so there is nowhere to save to.
      if (hasCopy() || !answer.answered.length) {
        throw listNotSavedError();
      }
      // Somebody new isn't asked about a past they can't have here.
      const isNew = await this.isNew(pubkey, answer.answered);
      stopIfChanged();
      if (isNew) {
        this.setWaiting(pubkey, answer.silent);
        break;
      }
      if (!question) {
        throw listNotSavedError();
      }
      const reply = await question();
      stopIfChanged();
      if (reply === "again") {
        continue;
      }
      if (reply !== "start") {
        throw listNotSavedError();
      }
      this.setWaiting(pubkey, answer.silent);
      break;
    }
    this.confirm(pubkey);
  }

  /** Relays that haven't said yet whether they hold an older list. */
  waiting(pubkey) {
    try {
      const kept = JSON.parse(
        localStorage.getItem(`${STORAGE_PREFIX}:${this.name}:${pubkey}`),
      );
      return Array.isArray(kept) ? sanitizeRelayList(kept) : [];
    } catch {
      return [];
    }
  }

  setWaiting(pubkey, relays) {
    const key = `${STORAGE_PREFIX}:${this.name}:${pubkey}`;
    try {
      if (relays.length) {
        localStorage.setItem(key, JSON.stringify(relays));
      } else {
        localStorage.removeItem(key);
      }
    } catch (error) {
      devLogger.warn(`[OwnList] Couldn't keep the waiting relays (${this.name})`, error);
    }
  }

  /** The relays to save to: all but those still waiting for an answer. */
  targets(pubkey, relays) {
    const waiting = this.waiting(pubkey);
    if (!waiting.length) {
      return relays;
    }
    const open = sanitizeRelayList(relays).filter((url) => !waiting.includes(url));
    if (!open.length) {
      throw listNotSavedError();
    }
    return open;
  }

  /**
   * Asks the relays that were silent when the list was started once more. An older
   * list that turns up is added to the new one, and saved everywhere.
   * @param {(events: object[]) => Promise<boolean>} add - false when unreadable.
   * @param {() => Promise<unknown>} save
   */
  async joinOlder(pubkey, { knownId, add, save }) {
    const before = this.waiting(pubkey);
    if (!before.length || this.joining) {
      return;
    }
    const session = this.session;
    this.joining = true;
    try {
      const answer = await this.ask(pubkey, before);
      const older = answer.events.filter((event) => event.id !== knownId());
      if (session !== this.session) {
        return;
      }
      if (older.length && !(await add(older))) {
        return;
      }
      if (session !== this.session) {
        return;
      }
      this.setWaiting(pubkey, answer.silent);
      if (older.length) {
        try {
          await save();
        } catch (error) {
          this.setWaiting(pubkey, before);
          throw error;
        }
      }
    } catch (error) {
      devLogger.warn(`[OwnList] Couldn't add the older list yet (${this.name})`, error);
    } finally {
      this.joining = false;
    }
  }
}
