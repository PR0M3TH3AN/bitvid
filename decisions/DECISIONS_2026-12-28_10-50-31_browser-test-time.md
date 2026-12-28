# Browser tests that run out of time

- The page comes straight from the local build. Only three files go through the test: the site's settings, and the two that know bitvid's own addresses. The test fails if one of them isn't changed. No time limit was raised.
- An empty page that isn't there after five seconds is asked for again, three times in all, then the test fails and says why. In the same browser the next one opens at once. Any other fault is passed on as it is. Why Firefox does it isn't known.
- The stand-in relay takes free ports in the browser tests. It keeps them from the moment it asks, so nothing can take them in between. Scripts that name a port get that one, as before.
- The test of the counting line measures what stands first under the heading. The row of topics comes in the same moment as the first cards and pushes the list down by its own height; the test no longer takes that for a jump.
