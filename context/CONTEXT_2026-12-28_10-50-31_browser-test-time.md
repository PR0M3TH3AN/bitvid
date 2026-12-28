# Browser tests that run out of time

- `usage-notice.spec.ts` handed every file of the page, more than 250, through the test one by one. On a slow machine the first card then took longer than its 60 seconds.
- In Firefox a new, still empty page sometimes never opens. The test waited for it until its own two minutes were over, about ten times in a run.
