# The storage library comes with the page

- `@aws-sdk/client-s3` stays at 3.637.0, the release that was fetched from esm.sh before. A much newer one sends other checksums, which not every storage service accepts.
- Its packages are pinned in `scripts/vendor/client-s3`, apart from bitvid's own. `npm run build:client-s3` builds the file and collects the licences.
- The XML reader inside is 4.5.7. It has a limit for special characters in one answer; ours fits a full page of 1000 files. An answer that defines its own is refused.
- The file is still loaded only when someone uses their own storage.
- `esm.sh` is out of the content rules, so only bitvid itself may send code.
