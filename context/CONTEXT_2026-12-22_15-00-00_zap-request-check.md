# Zap counting reads the payer's signed request

- Scope: `[payments]`, the zap totals and the popularity chart. One new module, `js/payments/zapReader.js`; `js/zapTotals.js` and `js/viewCountChart.js` use it. `js/app.js` is not touched.
- Base: `origin/main` 69b89d70. The zap files and their tests are the same on `origin/unstable`.
- Spec: `docs/nips/57.md` Appendix D, E and F; `docs/zap-tally-plan.md` §4.
- Done when: totals, the saved record of sent zaps and the chart follow signed requests and invoices only, with tests.
