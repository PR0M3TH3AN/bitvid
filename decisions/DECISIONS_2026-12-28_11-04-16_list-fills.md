# The list of videos fills reliably

- `NostrService.loadVideos` remembers its latest call. An earlier one that still waited for the site's lists stops there and returns nothing; the later one subscribes and draws.
- `refreshAllVideoGrids` loads Trending and Most Zapped again when one of them is open. Before, it loaded the recent videos.
- No waiting time changed, and the site's lists are still read before anybody's video is shown.
