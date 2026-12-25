// One reader for every video note bitvid can play, whatever app wrote it:
// bitvid's own notes (kind 30078, JSON content) and NIP-71 videos from other
// apps (kinds 21/22/34235/34236, metadata in tags). Anything that looks a video
// up by its id or address must read through here, or a video the feed can play
// comes back empty.
//
// Returns { invalid: true, reason } for a note it can't read. Callers must not
// keep that answer: it has no creator and no source.

import { convertEventToVideo } from "./nip71.js";
import { buildVideoFromNip71Event, NIP71_KINDS } from "./nip71IngestAdapter.js";

export function readVideoEvent(event) {
  return NIP71_KINDS.has(Number(event?.kind))
    ? buildVideoFromNip71Event(event)
    : convertEventToVideo(event);
}
