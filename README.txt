The Lunar Image Inspector v1.2.3 - by Rudi Bjørn Rasmussen
====================================================

This folder is a complete, self-contained website (HTML + JavaScript + data).
It must be served by a web server - double-clicking index.html will NOT work,
because browsers block background workers and data loading from file:// pages.

Run it on your own computer
---------------------------
1. Open a terminal in this folder.
2. Start a small web server, for example:
      python3 -m http.server 8000        (Python)
   or php -S localhost:8000              (PHP)
   or npx serve .                        (Node.js)
3. Open http://localhost:8000 in your browser.

Put it on a web host
--------------------
Upload the whole folder (keep the sub-folders js/, lib/ and data/) to any
web host, e.g. your PHP host. No server-side code or database is needed.

Updating
--------
Always upload ALL files of a new version (index.html and everything in js/, lib/
and data/), then reload the page with Ctrl+F5 (Cmd+Shift+R on Mac).
The page checks that index.html/js/app.js and js/formats.js         FITS and TIFF reading (with lib/UTIF.js + lib/pako_inflate.min.js)
js/worker.js belong to the same
version and shows a warning in the side panel if they do not.

Contents
--------
index.html            page, styles, logo
js/app.js             3D globe, labels, image layers, manual alignment
js/register-core.js   reference rendering + feature matching (placement)
js/ephem.js           Sun/Moon ephemeris (libration, sub-solar point)
js/worker.js          background worker running the analysis
lib/                  three.js and OpenCV.js (WebAssembly)
data/albedo2k.jpg     LRO LROC colour mosaic (NASA), greyscale 2048x1024 (used for placement)
data/refmap8k.jpg     8K reference map: LROC mosaic + LOLA relief shading (4K fallback: refmap4k.jpg)
data/dem_near.png     LOLA elevation (NASA), near side, 16-bit packed in R/G
data/dem_hi.png       LOLA elevation 16 px/degree, near side (fine alignment, loaded on demand)
data/albedo_hi.jpg    LROC mosaic 8K crop, near side (fine alignment, loaded on demand)
data/features.json    IAU Gazetteer of Planetary Nomenclature (9,036 features)
