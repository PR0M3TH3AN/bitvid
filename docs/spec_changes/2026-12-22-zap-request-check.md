# Zaps are counted from the payer's signed request

Source: `docs/nips/57.md`, Appendix D (a zap request has a valid signature, one `p` tag and at most one `e` tag), Appendix E (`description` holds the zap request, `bolt11` the invoice) and Appendix F (the invoice's amount must equal a stated amount).

## What changes

`js/payments/zapReader.js` now decides which receipts (9735) and bitvid tallies (30081) count, for the zap totals and the popularity chart alike. The target and the date come from the signed request and the sats from the invoice. `docs/zap-tally-plan.md` §4 has the full rule.

## Corrected expectations

| Test | Now |
| --- | --- |
| `zap-totals.test.mjs`, amount | the amount is the invoice's (Appendix E); without a readable invoice it is 0, where the test expected the request's `amount` |
| `zap-totals.test.mjs`, everything else | complete NIP-57 receipts from one shared fixture; every total asserted is unchanged |
| `video-card-zap-totals.test.mjs`, `modal-coordinator-zap-badge.test.mjs` | the same fixture; the text asserted is unchanged |
| `zap-time-series-chart.test.mjs` | the same fixture; a zap is on its request's day; the buckets asserted are unchanged |

New: `tests/zap-receipt-check.test.mjs`.

## Test integrity note

```yaml
test_integrity_note:
  change_type: ["spec_correction", "new_tests"]
  observable_outcomes:
    - "zap totals per video and channel, the saved record of sent zaps, chart buckets"
  determinism_controls:
    - "scripted relay answers, fixed dates, manual flush"
    - "real event hash and invoice reader; stand-in signature check, so no key is needed"
  anti_cheat_rationale:
    prevents: ["hard-coded return value", "over-mocking internal logic"]
  relaxation:
    did_relax_any_assertion: false
    if_true_explain_spec_basis: ""
```
