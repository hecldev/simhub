# Vendored front-end libraries

Served by SimHub itself so the app makes no requests to third-party CDNs
(see docs/data-flows.md). Update by fetching the named npm package version,
copying the listed files, and noting the change in CHANGELOG.md.

| Folder | Package | Version | Licence | Files |
|---|---|---|---|---|
| fontawesome | @fortawesome/fontawesome-free | 6.7.2 | Icons CC BY 4.0, fonts SIL OFL 1.1, code MIT | css/all.min.css, webfonts/* |
| geist | geist | 1.3.1 | SIL OFL 1.1 | Geist-Variable.woff2, GeistMono-Variable.woff2 (+ geist.css) |
| html2pdf | html2pdf.js | 0.10.1 | MIT | dist/html2pdf.bundle.min.js (SHA-512 matches the cdnjs SRI hash previously used) |
| qrcode | qrcode-generator | 1.4.4 | MIT | qrcode.js (draws the two-step sign-in QR code in the browser) |
| pdfjs | pdfjs-dist | 5.4.149 | Apache-2.0 | legacy/build/pdf.min.mjs, legacy/build/pdf.worker.min.mjs (reads the text of iRIS PDF briefings in the browser for Import from iRIS; loaded only on that page) |
