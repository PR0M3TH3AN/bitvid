# Decisions: zap counting

- One reader for receipts and tallies, so the badge and the chart count the same zaps.
- Signatures are checked on the main thread, in turns of about 8 ms or 4 checks, so no worker is needed.
- Checked requests are remembered (2,000), so the refetch every two minutes checks only new ones.
- The invoice and the targets are read before the signature, so events nobody asked about cost no check.
- When two requests name one invoice, it counts once. When several receipts carry one request, the smallest invoice is kept.
- No feature flag: the rule is NIP-57's, and `FEATURE_ZAP_TALLY` still turns tallies off.
