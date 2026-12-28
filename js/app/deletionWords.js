// js/app/deletionWords.js
//
// What the page says after "Delete": only what each place really answered.

const placeName = (url) => String(url).replace(/^wss?:\/\//i, "").replace(/\/+$/, "");
const listed = (urls) => urls.map(placeName).join(", ");

/** @param {Array<{url: string, state: "gone"|"refused"|"waiting", isTaken?: boolean}>} places */
export function describeDeletion(places = []) {
  const placesThat = (wanted) => places.filter(({ state }) => state === wanted).map(({ url }) => url);
  const [gone, waiting, refused] = ["gone", "waiting", "refused"].map(placesThat);
  if (places.length && gone.length === places.length) {
    return "Your video is deleted.";
  }
  const refusal = refused.length
    ? ` ${refused.length} refused: ${listed(refused)}. Your video may stay up there.`
    : "";
  const again = "bitvid tries again by itself while it's open.";
  if (!places.some(({ isTaken }) => isTaken)) {
    return waiting.length
      ? `Not deleted yet. No answer so far from: ${listed(waiting)}. ${again}${refusal}`
      : `Not deleted.${refusal}`;
  }
  if (waiting.length === 1 && !refused.length && gone.length > 1) {
    return `Nearly deleted. One place hasn't answered yet: ${listed(waiting)}. ${again}`;
  }
  const missing = waiting.length ? ` No answer so far from: ${listed(waiting)}. ${again}` : "";
  return `Deleted in ${gone.length} of ${places.length} places.${missing}${refusal}`;
}

/** Once the last silent place of a deletion has answered. */
export function describeLateAnswer({ refused = [] } = {}) {
  return refused.length
    ? `The last place has answered too. ${refused.length} refused: ${listed(refused)}. Your deleted video may stay up there.`
    : "The last place has answered too: your video is deleted.";
}
