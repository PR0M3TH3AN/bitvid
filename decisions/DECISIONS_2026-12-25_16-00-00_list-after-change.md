# A deleted or edited video shows at once

- Before, the page asked for the usual list load. That one is skipped within two seconds of the last load, and joins a load that is still running.
- Now the page's own copy decides. Cards change first, then the open lists are drawn again, and once more after a running load.
- The list somebody is on stays that list. Before, a delete or an edit switched to the newest videos.
- Channel pages ask the same guard as the other lists, so an old copy on a slow relay doesn't come back.
- A delete counts once one relay has taken it. Before, the card also left when no relay had confirmed anything, though everybody still saw the video. Now it stays, with "No relay has confirmed the delete yet, so your video may still be up. Try again in a bit." The copies for other video apps wait for the confirmed delete too.
