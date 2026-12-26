// js/ui/accountNotice.js
//
// One line about the account with one button, in the notices at the top of the
// page. It stays until × or until something takes it back.

const NOTICE_ID = "accountNotice";

function make(doc, tag, className, text = "") {
  const element = doc.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function createAccountNotice(doc) {
  const hide = () => doc.getElementById(NOTICE_ID)?.remove();

  const show = (text, { button = "", onPress = null } = {}) => {
    hide();
    const portal = doc.getElementById("notificationPortal");
    if (!portal) {
      return;
    }
    const notice = make(
      doc,
      "div",
      "notification-banner notification-banner--info account-notice",
    );
    notice.id = NOTICE_ID;
    notice.setAttribute("role", "status");
    notice.append(make(doc, "span", "account-notice__text", text));

    if (button) {
      const press = make(doc, "button", "btn account-press", button);
      press.type = "button";
      press.addEventListener("click", () => {
        hide();
        onPress?.();
      });
      notice.append(press);
    }

    const close = make(doc, "button", "btn-ghost account-press", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", hide);
    notice.append(close);
    portal.append(notice);
  };

  return { show, hide };
}
