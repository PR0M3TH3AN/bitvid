# Browser tests that run out of time

- The page comes straight from the local build. Only three files go through the test: the site's settings, and the two that know bitvid's own addresses. The test fails if one of them isn't changed. No time limit was raised.
- An empty page that isn't there after 15 seconds is asked for once more, then the test fails and says why. Any other fault is passed on as it is. Why Firefox does it isn't known.
