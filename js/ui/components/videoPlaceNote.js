// js/ui/components/videoPlaceNote.js
//
// The line under a chosen video that says where it was filmed. The place is
// left out by itself, without a question; the person can keep it in. Only a
// track of positions, which can't be taken out, asks before anything is sent.

import { readVideoPlace } from "../../utils/videoPlace.js";

export const PLACE_LEFT_OUT = "This video says where it was filmed. We leave that out.";
export const PLACE_KEPT = "This video says where it was filmed. That stays in.";
export const PLACE_TRACK =
  "This video holds a track of where it was filmed. bitvid can't take that out yet.";
export const PLACE_UNCHECKED =
  "bitvid couldn't check whether this video says where it was filmed.";

/** @param {HTMLElement|null} host an empty element in the window */
export function createVideoPlaceNote(host, { readPlace = readVideoPlace } = {}) {
  let round = 0;
  let answer = null;

  const show = (text, ...buttons) => {
    if (!host) {
      return;
    }
    const doc = host.ownerDocument;
    const line = doc.createElement("p");
    line.textContent = text;
    host.replaceChildren(
      line,
      ...buttons.map(([label, onPress]) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "btn-ghost focus-ring video-place-note__press";
        button.textContent = label;
        button.addEventListener("click", onPress);
        return button;
      }),
    );
  };

  const clear = () => {
    round += 1;
    answer?.(undefined);
    answer = null;
    host?.replaceChildren();
  };

  const showPlace = (files, isKept, onSwitch) => {
    show(isKept ? PLACE_KEPT : PLACE_LEFT_OUT, [
      isKept ? "Leave it out" : "Keep it in",
      () => {
        showPlace(files, !isKept, onSwitch);
        host.querySelector("button")?.focus();
        onSwitch(isKept ? files.without : files.chosen);
      },
    ]);
  };

  /**
   * The file to upload for the one that was chosen: null when the person
   * cancels, undefined when another file was chosen meanwhile.
   * @param {(file: File) => void} onSwitch the person wants the other one after all
   */
  const choose = async (file, onSwitch) => {
    clear();
    const own = round;
    const found = await readPlace(file);
    if (own !== round) {
      return undefined;
    }
    if (found.hasTrack && host) {
      return new Promise((resolve) => {
        answer = resolve;
        const press = (value) => () => {
          answer = null;
          clear();
          resolve(value);
        };
        show(PLACE_TRACK, ["Upload anyway", press(file)], ["Cancel", press(null)]);
      });
    }
    if (found.hasPlace) {
      showPlace({ chosen: file, without: found.withoutPlace }, false, onSwitch);
    } else if (found.isUnchecked) {
      show(PLACE_UNCHECKED);
    }
    return found.withoutPlace;
  };

  return { choose, clear };
}
