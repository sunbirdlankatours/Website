PDF.js 6.5.438 (legacy build, for older phones too), by Mozilla: https://github.com/mozilla/pdf.js
Licence: Apache-2.0 (LICENSE here; the fonts and image decoders have their own licence files).
From the npm package pdfjs-dist 6.5.438. Left out: cmaps (Chinese/Japanese/Korean text), quickjs (PDF scripts).

Used by the client trips page (worker/src/trips.js): it draws a client's itinerary PDF right in the page,
so it shows the same on every phone, including Android and WhatsApp's own browser.
To update: put the new version in a new folder (pdfjs-<version>) and change PDFJS in worker/src/trips.js.
