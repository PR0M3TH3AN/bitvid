# NostrClient Architecture Overview

The `NostrClient` (`js/nostr/client.js`) is the central controller for all Nostr network interactions in the application. It acts as a singleton facade over the `nostr-tools` library, managing relay connections, event subscriptions, state synchronization, and cryptographic signing.

## Core Responsibilities

1.  **Connection Management**: Maintains a persistent connection pool (`SimplePool`) to multiple relays.
2.  **State Management**: Tracks the global state of video events, including history, active versions, and deletions.
3.  **Event Ingestion**: Handles high-volume event streams with buffering and deduplication.
4.  **Caching**: Implements a persistent IndexedDB cache to support "Stale-While-Revalidate" loading (instant UI render).
5.  **Signer Orchestration**: Manages NIP-07 (Browser Extension), NIP-46 (Remote Signer), and Local (nsec) signers seamlessly.

## State Management

The client maintains three primary state maps to ensure data consistency:

*   **`allEvents`** (`Map<string, VideoObject>`):
    *   Stores *every* valid video event fetched from relays, indexed by Event ID.
    *   Used for history preservation and resolving direct links to specific versions.

*   **`activeMap`** (`Map<string, VideoObject>`):
    *   The "materialized view" used by the UI.
    *   Keys are the author and `videoRootId` (`ROOT:<pubkey>:<videoRootId>`) for versioned edits, or `pubkey:dTag` for addressable events.
    *   Values are the *latest* valid version of the video.
    *   **Invariant**: Only one entry exists per "video entity", ensuring the UI displays the most recent edit.

*   **`tombstones`** (`Map<string, timestamp>`):
    *   Tracks deletions ("deleted" entries and Kind 5).
    *   Keys name the author and the video's number, its address, or one version.
    *   Values are the timestamp of the deletion.
    *   **Invariant**: Events older than the tombstone are strictly ignored, preventing "zombie" events from reappearing.

## Lists Are Checked Before They Count

A list decides what is shown and where things are sent, and a person's own ones are saved again. So `js/nostr/listCheck.js` checks the signature of every list as it comes in from a relay: the admins' and community lists, subscriptions, blocks, topics, follows, relay lists and file servers. One that doesn't pass counts as not there, and the next relay's copy is used.

*   **The admins' lists** are kept in the browser with their dates. An older copy from a relay doesn't replace a newer one.
*   **Profiles** (kind 0) are checked in the same place.
*   **Mute lists** (kind 10000) are checked for accounts whose list is fetched with `fetchListIncrementally`.
*   **In tests**, sign lists with a real key. `tests/test-helpers/made-up-admin.mjs` makes an account of the tests' own the site's admin.

## Data Ingestion Flow

The `subscribeVideos` method implements a buffered ingestion pipeline to handle high-throughput streams without freezing the UI:

1.  **Subscription**: Opens a subscription to all connected relays.
2.  **Buffering**: Incoming events are pushed to an `eventBuffer` array immediately.
3.  **Debouncing**: A timer flushes the buffer every ~75ms (or when full).
4.  **Processing (Flush)**:
    *   Events are parsed and validated.
    *   **Tombstone Check**: If an event predates a known deletion, it is discarded.
    *   **Latest-Wins Resolution**: The new event's `created_at` is compared against the existing entry in `activeMap`.
    *   **Update**: If the new event is newer, `activeMap` is updated, and the UI callback is triggered.
5.  **Persistence**: The updated state is asynchronously persisted to IndexedDB.

```mermaid
graph TD
    Relay[Relays] -->|Event Stream| Buffer[Event Buffer]
    Buffer -->|Debounce Timer| Processor[Processor]
    Processor -->|Check| Tombstones{Is Deleted?}
    Tombstones -->|Yes| Discard[Discard]
    Tombstones -->|No| Compare{Is Newer?}
    Compare -->|No| Discard
    Compare -->|Yes| ActiveMap[Update ActiveMap]
    ActiveMap --> UI[Update UI]
    ActiveMap --> IDB[(IndexedDB Cache)]
```

## Publishing Lifecycle

Creating and editing content involves a coordinated sequence of events to satisfy multiple NIPs:

1.  **Preparation**: The client normalizes the input (Title, Magnet, URL) and generates a unique `d` tag (NIP-33) and `videoRootId` (V3 Schema).
2.  **Signing**: The payload is signed by the active signer (Extension, NIP-46, or Local).
3.  **Primary Publish**: The main Kind 30078 event is broadcast to relays.
4.  **Mirroring (NIP-94)**: If a hosted URL is present, a Kind 1063 "File Header" event is *also* published. This ensures compatibility with generic file-sharing clients.
5.  **Tagging (NIP-71)**: If categories/tags are used, a Kind 22 event is published referencing the video. This keeps the main event payload lightweight.

## Deletion & Versioning

The client implements a robust deletion strategy to handle the immutable nature of Nostr events:

### Versioning
Edits are new events that share the same `d` tag and `videoRootId`. The client's `hydrateVideoHistory` method reconstructs the timeline by fetching all events with the matching `d` tag and sorting by `created_at`.

### Soft Delete (Revert)
The `revertVideo` method publishes a new version of the video where the content is replaced with a tombstone marker (`deleted: true`). This hides the video from the feed while preserving the history chain.

### Hard Delete (Nuclear Option)
The `deleteAllVersions` method attempts to physically remove data from relays (NIP-09):
1.  **Hydration**: Fetches the full history to identify every Event ID (`e` tags) and Address (`a` tags).
2.  **Tombstone**: Publishes a "Soft Delete" event to ensure immediate hiding.
3.  **Pruning**: Publishes a Kind 5 (Deletion) event listing all historical IDs and addresses, but not the "deleted" entries: they stay, so that they beat an old copy from a relay that missed the deletion. The request's time is just before theirs.
4.  **Every relay's own answer**: `js/nostr/sendDeletion.js` returns `places`: one `{ url, state, isTaken }` for each relay. `state` is what stands there now: `gone`, `refused` (it still gives a version out) or `waiting` (no answer). `isTaken` is true once the relay has taken the deletion, and only that lets a file go. The page's words come from `js/app/deletionWords.js`. A silent relay is kept in `bitvid:deletionsWaiting:v1` (signed events only, 30 days at most) and tried again after 15 s, 1, 5 and then every 15 minutes while the page is open, when the connection is back, and at the next visit.

### Reading deletions
`js/nostr/deletions.js` and `js/nostr/tombstones.js`:

*   A "deleted" entry counts without a title or an address too. A Kind 5 counts for its author's own videos. Both are checked in `js/nostr/listCheck.js`, where every relay's events pass, whatever was asked for.
*   What is deleted is remembered by the video's number, its address or a version's ID, always with the author, and covers what was there up to that time. A later version counts again.
*   bitvid's own videos in a list are asked about once a visit, with small questions that nothing waits for. `videos:gone` then takes them out of every open list, and closes the player.
*   A link waits at most 1.5 s for the question and says "This video was deleted by its author."
*   Videos from other apps aren't asked about.
5.  **Local Guard**: Once at least one relay has taken the marker or the Kind 5 event, a local tombstone is recorded to prevent the client from re-displaying cached versions. When no relay has confirmed either, nothing is marked: the video stays in sight, its file stays in storage, and the page says so.

### What the page shows
`js/app/listAfterChange.js` listens for `videos:deleted` and `videos:edited`. It takes a deleted card away, or shows the edited version, from the page's own copy at once. Then it draws the open lists again, and once more after a load that was still running. It doesn't wait for a relay to send the change back, but a delete that no relay has confirmed changes nothing.

## Direct Messages

The client supports a dual-stack DM system to ensure compatibility and privacy:

*   **NIP-04 (Legacy)**:
    *   Uses simple ECDH encryption (Kind 4).
    *   **Pros**: Supported by almost all clients.
    *   **Cons**: Leaks metadata (who is talking to whom).
    *   **Usage**: Default fallback for text messages.

*   **NIP-17 (Private / Gift Wrap)**:
    *   Uses a "Russian Doll" onion encryption scheme (Kind 1059 -> Kind 13 -> Kind 14).
    *   **Pros**: Hides sender, receiver, and content from relays.
    *   **Cons**: Higher complexity and bandwidth.
    *   **Usage**: Required for attachments (images/videos) and strictly private conversations.

The `sendDirectMessage` method automatically selects the appropriate protocol based on the content (e.g., attachments force NIP-17).

## Caching Strategy (`EventsCacheStore`)

To provide an "app-like" experience, the client persists its state to IndexedDB (`bitvid-events-cache-3`). `js/nostr/forgetOlderVideos.js` removes what earlier versions kept under other names.

*   **Fingerprinting**: To minimize I/O, the store tracks JSON fingerprints (hashes) of all persisted events.
*   **Incremental Persistence**: Only changed events (where fingerprint differs) are written to IDB during a snapshot.
*   **Stale-While-Revalidate**: On startup (`init()`), the client immediately loads data from IDB to render the UI, then connects to relays to fetch updates.

## What the Start Waits For

*   **The view** (heading and "Loading…") stands as soon as the page's own files are there. No relay is needed.
*   **The lists of videos** of a signed-out visitor begin once the admins' lists are read (`js/app/openListsEarly.js`): from this browser on a later visit, on a first visit from a relay that has them, after every relay connected by then has answered. "Read" means that a relay had the block list itself, also an empty one. A relay without it says nothing, and "nothing" isn't kept in the browser.
*   **Five seconds at most.** If nobody has answered with the lists by then, the videos come without them. bitvid goes on asking, at growing intervals, and what turns out to be blocked goes. The built-in list (`js/neverShown.js`) holds from the first card on.
*   **Somebody who is signed in** waits for the whole start, because their own lists come with it. So do pages that aren't lists of videos, and links to a video.
*   **Every other relay goes on connecting.** `poolReady` resolves before the relays are connected, `init()` when each has connected or given up. A question gives up on a relay after 4.4 seconds; if that relay opens later, the live questions are asked again.
*   **Reports** about the videos are asked for before their cards are drawn. The list waits for the relays that are connected, or while none is, for the first that answers, one second at most; what another one answers later reaches the cards that stand there (`ModerationService._backfillReports`).
*   **Late videos** join behind the cards that are on the screen during the first 30 seconds (`VideoListView.keepPlacesOnScreen`).

## Signer Integration

The client abstracts the signing mechanism, allowing the user to switch between methods without changing application logic:

1.  **NIP-07 (Extension)**: Delegates signing to a browser extension (e.g., Alby, nos2x).
2.  **NIP-46 (Remote/Bunker)**: Uses a partial `NostrClient` instance to communicate with a remote signer via a relay.
3.  **Local (NIP-01)**: Uses a local private key (nsec) stored in `sessionStorage` (encrypted).

The `activeSigner` object is normalized to expose a standard interface (`signEvent`, `nip04Encrypt`, `nip44Encrypt`), regardless of the underlying implementation.

## Implicit Invariants

Maintaining these invariants is critical for the stability of the application:

1.  **Active Map Consistency**: `activeMap` must *only* contain the single latest version of a video series.
    *   *Violation*: If two versions of the same video exist in `activeMap`, the UI will duplicate the card or flicker.
2.  **Tombstone Authority**: Any event, regardless of its source (relay or cache), MUST be discarded if its `created_at` is older than the timestamp in `tombstones.get(activeKey)`.
    *   *Violation*: Deleted videos will reappear ("zombie events").
3.  **History Integrity**: All versions in a history chain must share the same author and the same `videoRootId` (V3) or `d` tag (V2). Two authors may both call a video "video1", so compare videos with `videoKey` (`js/utils/videoKey.js`), never by `videoRootId` alone.
    *   *Violation*: The history log will be fragmented or incomplete.

## Saving a Profile

A profile (kind 0) is replaced as a whole, so everything that isn't sent again is gone. `js/ownProfile.js` is the only place that writes one:

*   `readOwnProfile` asks every relay and takes the newest event that its owner signed. The browser's profile cache holds only what bitvid shows, so it never fills the form.
*   `withChanges` writes the changed fields anew and keeps every other field exactly as it was. Tags stay too.
*   It is read once more right before signing. Where the same field changed elsewhere, the form says so and nothing is saved.

## The Address of a Tip

`js/payments/creatorAddress.js` reads it right before a tip: the newest profile that the creator signed counts, and none that is older than one this browser has checked before. The tip form asks when it opens, and "Send" uses that answer for a minute. Without a checked address nothing is sent. In tests, hand `ZapController` a `payments.readCreatorAddress`.

### When a Payment Gets No Answer

`js/payments/paymentOutcome.js` decides what is known. After a refusal from its list (`isRefusal`) nothing was paid. After anything else, silence included, the wallet is asked about that very invoice with `lookup_invoice`. If that brings no clear answer, the error carries `paymentUnclear`.

Both tip forms hand what is open to `js/payments/openTip.js`. It keeps it for that account and that video or channel, for this visit, and forgets it only when nothing was paid (`mayForgetTip`). `payOpenTip` sends a part that may have been paid with the same invoice (`sendPayment(…, { again: true })`): the wallet is asked first, and a refusal because it is already paid counts as paid. When the invoice is over, a new one is made only after the person presses "Send it again" (`js/ui/openTipForm.js`).

## Common Pitfalls

1.  **Direct State Mutation**:
    *   *Don't*: `client.activeMap.set(key, video)` manually.
    *   *Do*: Use `_processAndCacheEvent(evt)` or let `VideoEventBuffer` handle it. The client needs to run deduplication and tombstone checks.
2.  **Stable ID Assumption**:
    *   *Don't*: Rely on `event.id` as a permanent reference to a video.
    *   *Do*: Use `videoRootId` or the `d` tag. `event.id` changes every time the user edits the title/thumbnail.
3.  **Sync vs Async State**:
    *   *Don't*: Expect `client.allEvents` to be populated immediately after `init()`.
    *   *Do*: Use `restoreLocalData()` (awaited in `init`) which loads the cache, but network updates arrive asynchronously via subscriptions.
