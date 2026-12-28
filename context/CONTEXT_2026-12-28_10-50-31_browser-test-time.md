# Browser tests that run out of time

- `usage-notice.spec.ts` handed every file of the page through the test one by one, which it doesn't need. That isn't where its time went: most of it is the wait until a view is counted.
- In Firefox a new, still empty page sometimes never opens. The test waited for it until its own two minutes were over, about ten times in a run.
