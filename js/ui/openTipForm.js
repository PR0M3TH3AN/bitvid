// js/ui/openTipForm.js
//
// What a tip form shows while a part of a tip is open: that part, which can't be
// changed, and "Don't send the rest". And the question before a new payment for a
// part that may have been paid already. Both tip forms use it.

const inRow = "flex flex-wrap items-center justify-end gap-2";

function makeButton(doc, name, className, onPress) {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = name;
  button.addEventListener("click", onPress);
  return button;
}

/**
 * @param {object} form
 * @param {HTMLInputElement} form.amount
 * @param {HTMLTextAreaElement} [form.comment]
 * @param {HTMLElement} form.sendButton
 * @param {number|null} open - the sats that are open, null when nothing is.
 * @param {() => void} [onDrop] - for "Don't send the rest"; without it there is no such button.
 */
export function showOpenAmount({ amount, comment, sendButton }, open, onDrop) {
  const locked = open !== null;
  for (const field of [amount, comment]) {
    if (!field) continue;
    field.readOnly = locked;
    if (locked) field.dataset.state = "locked";
    else delete field.dataset.state;
  }
  if (locked && amount) amount.value = String(open);
  const row = sendButton?.parentElement;
  row?.querySelector?.("[data-drop-tip]")?.remove();
  if (!locked || !onDrop || !row) return;
  const drop = makeButton(sendButton.ownerDocument, "Don't send the rest", "btn-ghost", () => {
    onDrop();
    amount?.focus?.();
  });
  drop.dataset.dropTip = "";
  row.classList.add("flex-wrap");
  sendButton.before(drop);
}

/**
 * @param {object} form
 * @param {HTMLElement} form.status - the form's status line, which says the text.
 * @param {HTMLElement} form.sendButton
 * @param {string} form.text
 * @returns {{answer: Promise<boolean|null>, cancel: () => void}} true for "Send it
 *   again", false for "Don't send", null when the form went away without an answer.
 */
export function askTipAgain({ status, sendButton, text }) {
  if (!status || !sendButton) return { answer: Promise.resolve(null), cancel() {} };
  const doc = sendButton.ownerDocument;
  const box = doc.createElement("div");
  box.className = inRow;
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Send it again?");
  let close;
  const answer = new Promise((resolve) => {
    close = (value) => {
      const hadFocus = box.contains(doc.activeElement);
      box.remove();
      sendButton.classList.remove("hidden");
      if (hadFocus && value !== null) sendButton.focus();
      resolve(value);
    };
  });
  box.append(
    makeButton(doc, "Don't send", "btn", () => close(false)),
    makeButton(doc, "Send it again", "btn-ghost", () => close(true))
  );
  status.textContent = text;
  sendButton.classList.add("hidden");
  sendButton.after(box);
  box.firstChild.focus();
  return { answer, cancel: () => close(null) };
}
