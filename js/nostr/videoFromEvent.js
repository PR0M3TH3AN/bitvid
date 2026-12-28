// What the look-ups of one video make of its event: bitvid's own form, or the
// one other apps publish. The first page reads those with the same adapter.

import { convertEventToVideo } from "./nip71.js";
import { NIP71_KINDS, buildVideoFromNip71Event } from "./nip71IngestAdapter.js";

/** `invalid` when there is nothing in it that could be played here. */
export function videoFromEvent(event) {
  return NIP71_KINDS.has(Number(event?.kind))
    ? buildVideoFromNip71Event(event)
    : convertEventToVideo(event);
}
