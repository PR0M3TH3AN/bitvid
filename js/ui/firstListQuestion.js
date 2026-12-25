// The question before a first list is saved while some relays are silent.
import { showConfirm } from "./confirmDialog.js";

const QUESTIONS = {
  subscriptions: "Have you subscribed to anybody on bitvid before?",
  blocks:
    "Have you blocked or muted anybody before, on bitvid or in another Nostr app?",
};

/** @returns {Promise<"again"|"start"|null>} null when the question is closed. */
export async function askAboutEarlierList(name) {
  const answer = await showConfirm(
    `We couldn't reach all of your relays. ${QUESTIONS[name]}`,
    {
      confirmLabel: "Yes, try again",
      cancelLabel: "No, start now",
      dismissValue: null,
    },
  );
  if (answer === null) {
    return null;
  }
  return answer ? "again" : "start";
}
