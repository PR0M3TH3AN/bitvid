// What the block list keeps besides the accounts bitvid blocks itself.

// The mute list is shared with other apps, which also mute words, topics and
// threads in it. These tags are ours or say how the list is packed.
const OUR_TAGS = new Set(["p", "d", "encrypted", "encryption", "alt", "client"]);
const UNSAVED_PREFIX = "bitvid:blocks-unsaved";

/** Everything in these tags that bitvid doesn't manage, each once. */
export function otherMutesInTags(tags) {
  const seen = new Set();
  return (Array.isArray(tags) ? tags : []).filter((tag) => {
    if (
      !Array.isArray(tag) ||
      tag.length < 2 ||
      !tag.every((part) => typeof part === "string") ||
      OUR_TAGS.has(tag[0].trim().toLowerCase())
    ) {
      return false;
    }
    const key = JSON.stringify(tag);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/** The same for the private half, once decrypted. */
export function otherMutesInText(text) {
  if (typeof text !== "string" || !text) {
    return [];
  }
  try {
    const parsed = JSON.parse(text);
    return otherMutesInTags(Array.isArray(parsed) ? parsed : parsed?.tags);
  } catch {
    return [];
  }
}

/** Ciphertext, as opposed to a note somebody wrote into the list by hand. */
export function looksEncrypted(content) {
  return (
    typeof content === "string" &&
    /^[A-Za-z0-9+/_-]{24,}={0,2}(\?iv=[A-Za-z0-9+/=_-]+)?$/.test(content.trim())
  );
}

export function loadUnsaved(pubkey) {
  let kept = null;
  try {
    kept = JSON.parse(localStorage.getItem(`${UNSAVED_PREFIX}:${pubkey}`));
  } catch {
    // Nothing kept, or no storage.
  }
  return {
    block: new Set(Array.isArray(kept?.block) ? kept.block : []),
    mute: new Set(Array.isArray(kept?.mute) ? kept.mute : []),
  };
}

export function storeUnsaved(pubkey, { block, mute }) {
  const key = `${UNSAVED_PREFIX}:${pubkey}`;
  try {
    if (block.size + mute.size) {
      localStorage.setItem(
        key,
        JSON.stringify({ block: [...block], mute: [...mute] }),
      );
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // No storage: it stays hidden until the page is closed.
  }
}
