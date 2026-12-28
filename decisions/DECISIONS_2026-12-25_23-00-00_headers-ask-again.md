# Browsers ask for scripts again after an update

- `_headers` told browsers to keep everything under `/js/` and `/css/` for a year. Only a few entry files have a name that changes with their content, so old scripts could run in a new page.
- Both folders now say `max-age=0, must-revalidate`, as on bitvid.network. An unchanged file is not sent again.
- No second rule for the few files with changing names: some hosts join the values of all rules that match.
- A browser that already keeps a file for a year may go on using it until its cache is cleared. A header cannot change that afterwards.
