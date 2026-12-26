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
export const PLACE_MAYBE_TRACK =
  "This video may hold a track of where it was filmed. bitvid can't take that out yet.";
export const PLACE_REST_UNCHECKED = "bitvid couldn't check the end of the file.";
export const PLACE_STILL_STORED = "The first upload is still in your storage.";
export const PLACE_UNCHECKED =
  "bitvid couldn't check whether this video says where it was filmed.";

/** @param {HTMLElement|null} host an empty element in the window */
export function createVideoPlaceNote(host, { readPlace = readVideoPlace } = {}) {
  let round = 0;
  let answer = null;
  let isKept = false;
  let isKeptUploaded = false;

  const show = (text, ...buttons) => {
    if (!host) {
      return;
    }
    const doc = host.ownerDocument;
    const line = doc.createElement("p");
    line.textContent = text;
    const presses = doc.createElement("div");
    presses.className = "video-place-note__presses";
    presses.append(
      ...buttons.map(([label, onPress]) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "btn-ghost focus-ring video-place-note__press";
        button.textContent = label;
        button.addEventListener("click", onPress);
        return button;
      }),
    );
    host.replaceChildren(line, ...(buttons.length ? [presses] : []));
  };

  const clear = () => {
    round += 1;
    answer?.(undefined);
    answer = null;
    isKept = false;
    isKeptUploaded = false;
    host?.replaceChildren();
  };

  const showPlace = (files, onSwitch) => {
    const text = isKept
      ? [PLACE_KEPT]
      : [
          PLACE_LEFT_OUT,
          files.isUnchecked && PLACE_REST_UNCHECKED,
          isKeptUploaded && PLACE_STILL_STORED,
        ];
    show(text.filter(Boolean).join(" "), [
      isKept ? "Leave it out" : "Keep it in",
      () => {
        isKept = !isKept;
        showPlace(files, onSwitch);
        host.querySelector("button")?.focus();
        onSwitch(isKept ? files.chosen : files.without);
      },
    ]);
  };

  /** The window says so when the file it was given last is uploaded. */
  const uploaded = () => {
    isKeptUploaded ||= isKept;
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
    if ((found.hasTrack || found.mayHaveTrack) && host) {
      return new Promise((resolve) => {
        answer = resolve;
        const press = (value) => () => {
          answer = null;
          clear();
          resolve(value);
        };
        show(found.hasTrack ? PLACE_TRACK : PLACE_MAYBE_TRACK, ["Upload anyway", press(file)], ["Cancel", press(null)]);
      });
    }
    if (found.hasPlace) {
      const { withoutPlace: without, isUnchecked } = found;
      showPlace({ chosen: file, without, isUnchecked }, onSwitch);
    } else if (found.isUnchecked) {
      show(PLACE_UNCHECKED);
    }
    return found.withoutPlace;
  };

  return { choose, clear, uploaded };
}
