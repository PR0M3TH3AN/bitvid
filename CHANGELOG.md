# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- An MP4 or MOV that says where it was filmed is uploaded without that, and the window says so, with "Keep it in" beside it. The file keeps its length and isn't converted. A track of positions can't be taken out yet; bitvid asks before it uploads one.
- New views for Kids, History, Search, Subscriptions, and Docs. (PR #2129, PR #2153 by PR0M3TH3AN)
- Comprehensive test suite for Nostr features and UI components. (PR #2153 by PR0M3TH3AN)
- Provider-agnostic S3 multipart upload helpers to support large file uploads and bucket management. (PR #1620 by PR0M3TH3AN)

### Changed

- If your signer is on another device, you have a minute to confirm there, also when something of yours is encrypted. bitvid says that it's waiting, and asks once.
- If you repost or mirror a video without an account, bitvid tells you that you can't undo it here.
- Screen readers find the "…" menus and the other small panels that open over the page.
- While bitvid can't tell yet whose videos it shows, the list says that it's fetching them, and after a while that it can't show them right now. An invite-only site doesn't ask visitors to upload the first video.
- A long menu stays inside the window and scrolls if the window is low.
- A video's menu keeps what counts for you apart from what counts for everyone. "Hide this creator" is private to you, "Block this creator" and "Block this video" are for the site's owner. "Mute this creator" does the same as "Hide", but anyone can see your mute list. The messages say what a press does.
- Deleting a video goes on when one relay refuses at once and the others haven't answered yet: bitvid names them and tries again by itself. A link to a deleted video says so until you close the message or go on.
- The forms for an appeal, a bug, a feature request and feedback say that everything written in them is public.
- "Download backup", under the new keys, is a button like the ones beside it. It was dark red on a dark ground.
- bitvid notices when your extension has switched to another account, and sends nothing in the wrong name. It tells you what to do, and saves again as soon as the extension is back. A list that can't be opened right now says so too, and stays as it is.
- What you publish goes out under your name or not at all. If you decline in your signer, or it doesn't answer, bitvid says so, and the upload form keeps what you filled in.
- Videos that creators publish with other Nostr apps open from a link and play in embeds, not only from the first page. If a video has nothing to play, the frame says so.
- An embedded video follows the site's lists like a direct link. If it can't be shown, the frame says "This video isn't available on BitVid.", without a picture or title.
- A blocked account stays hidden whatever other list it's on: in lists, search, comments, links and the player, on its own page and when signing in.
- Blocking an account takes it off the whitelist. Undoing the block doesn't approve it again, and the messages say what holds after each press. If a change gets through only in part, or not at all, the button says so. For moderators the buttons say "site owner only", because only the owner's lists count.
- An account that isn't approved yet reads "BitVid is invite-only for now. Ask for an invite below." when it tries to sign in. The form stands below, also while a new key is made. It says that everything written in it is public.
- The lines about where a video was filmed say what each press does, and the question says that nothing is uploaded yet. "Title" has a red frame only after "Publish" was pressed without one.
- Badges and small marks can be read in the light and the dark look.
- Before something of yours is saved, bitvid asks your relays eight at a time, and each one has its own time to answer. Profiles are checked like lists.
- While BitLogin is locked, the sign-in window shows only what unlocks. With an upload running, bitvid says that it goes on, and that signing out stops it. After too many wrong PINs the line says so. Notices stand below the header.
- First visit: the welcome window no longer names a waiting time, and nothing lies over its button. "Loading videos…" appears only when loading takes long.
- Tips: when your wallet's limit is reached, the form says whether the creator was paid and what to do next. The question before sending a part again names the sats.
- Tips: Send again pays only what is still open. If the wallet doesn't answer, bitvid asks it about that payment, and the next Send uses the same invoice, which can be paid only once.
- Profiles are checked before a tip: the newest one that the creator signed counts. When only bitvid's part of a tip is missing, the page says so, and "Send" sends that part.
- Documentation alignment and updates. (PR #2563 by PR0M3TH3AN)
- Cleanup of Search Filter Modal comments. (PR #2562 by PR0M3TH3AN)
- Performance improvements for documentation scroll spy. (PR #2129 by PR0M3TH3AN)
- Optimized Nostr login speed. (PR #2153 by PR0M3TH3AN)
- Updated `nostr-tools`, `floating-ui`, and `crypto-helpers` dependencies. (PR #2153 by PR0M3TH3AN)
- Major repository update and synchronization (Commit `b429b1c` by thePR0M3TH3AN)
- Removed runtime `ASSET_VERSION` query-string cache busting for static assets. Deployment freshness is now driven by build-time hashed filenames and `asset-manifest.json` rewrites.

### Fixed

- A video opened by its link starts sooner, and likes under a video, your history and videos that somebody deleted no longer take seven seconds to follow. bitvid went on waiting after every relay had answered.
- The menu on a creator's own page shows only the rows that apply to you, and offers "Unmute this creator" once you have muted somebody. It closes as soon as you press a row, and opens again afterwards.
- The list of videos fills reliably on a slow connection, and Trending and Most Zapped stay what they are when the page updates itself.
- A choice in a card's menu runs once. A repost from there is sent once, and one press on a list button changes the list once.
- A deleted video stays deleted, also when one relay has missed it and still gives an older version out. A link to it says "This video was deleted by its author." After "Delete", bitvid says which places haven't answered yet, and tries those again by itself.
- A video's versions are its author's own. Two authors who both call a video "video1" both have it in the lists, each with its own edits, date and details.
- In the edit window, a picture still uploading no longer gets lost when a new video is chosen, and the other way round.
- bitvid starts from its own files alone. The library for a person's own storage comes with the page too, instead of from another server.
- When no relay can be reached, an empty list says so instead of "Be the first to upload one!". A relay that refused is tried again, and the open list fills by itself once one answers.
- When the files in a person's storage can't be listed, My Videos says so instead of showing nothing.
- Notices at the top of the page stand on a solid ground with the page's own text colour, so they can be read on light and dark.
- The page follows a sign-out, a lock and an account change in BitLogin. While it is locked, what belongs to the account is covered and nothing is cleared.
- An account signed in with an extension is no longer replaced at each page load by a BitLogin account remembered from the last visit. That one can still be chosen in the profile.
- Every sign-out closes the account's other windows, empties the upload form and leaves Subscriptions and History.
- Lists are checked before they count: the admins' and community lists, and a person's own subscriptions, blocks, topics and relays.
- The page no longer waits for the slowest relay. The view stands at once, and a signed-out visitor's videos come as soon as the admins' lists are read, or after five seconds. Relays that connect later still add theirs, without moving what is on the screen.
- A video published by its address no longer gets the length, size or fingerprint of a file that was chosen before it.
- Editing your profile keeps everything you didn't change.
- An uploaded picture is called "picture" in its address, not after the chosen file.
- Closing the upload or edit window, or choosing another file, now stops a running video upload. It used to go on unseen.
- Pictures are made ready before upload (thumbnails, profile picture, banner): drawn anew the right way up, at most 1,600 pixels on the longest side, banners 2,000. See-through pictures stay see-through, moving ones keep moving. One that can't be opened isn't uploaded, and the page says so.
- After a failed thumbnail upload the address field can be used again, and the same file can be chosen again.
- Reverted webseed regression fix (PR #2002 by thePR0M3TH3AN)

### Security

- Fixed magnet parameter injection vulnerability via `xt` parameter decoding. (PR #2345 by PR0M3TH3AN)
