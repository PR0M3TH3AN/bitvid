# Tips say where they go

- **bitvid's share waits for the creator's.** `splitAndZap` used to pay the platform even when the creator's payment failed. The platform receipt is now marked unpaid instead, so the existing retry picks up both parts.
- **A retry stops at the first part that fails** and keeps that part and the ones after it. It no longer reports success over a failed receipt, or starts over after an error and pays a finished part twice.
- **No fallback to the platform address.** The code already refused a tip to a creator without a Lightning address. The config comment and docs said it went to the platform; they now say what the code does, and a test holds it.
- **One wording for both tip windows**, in `js/payments/zapSplitRules.js`. A channel paid at bitvid's own address says that the whole tip goes to bitvid.
- **Terms page** `content/docs/community/how-tips-work.md`. A test fails if its percentages differ from `PLATFORM_FEE_PERCENT`.
- **The share is 8%** (30% before), the owner's decision, 24 December 2026.
