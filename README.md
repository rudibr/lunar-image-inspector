# The Lunar Image Inspector

![The Lunar Image Inspector – Kepler and Mare Insularum, placed and labelled](docs/banner.jpg)

by Rudi Bjørn Rasmussen · https://astronet.dk/lunar-image-inspector/

Drop your own telescope image of the Moon (full disc or close-up, any rotation, mirrored or not; JPG, PNG, TIFF, FITS)
onto a 3D globe. The page works out where the image belongs – a "plate solver" for the Moon – and labels every
named crater, mare, mountain and rille in view. Everything runs in the browser; images are never uploaded.

**Try it:** https://astronet.dk/lunar-image-inspector/ · **Demo video:** https://youtu.be/IvaEHuImCdM

![Drop an image onto the globe – it is solved and labelled](docs/demo.gif)

Features: automatic placement (rendered LRO/LOLA reference + ORB/SIFT matching, libration fit, fine-alignment mesh),
2D view with PNG export, feature search, feature info (LOLA depth/height estimates, Wikipedia summary),
ruler in km/mi, landing sites, manual placement, diagnostics.

See `README.txt` for hosting/upload notes and `CREDITS.txt` for data credits and licences.

## Licence

The code of The Lunar Image Inspector (`index.html`, `js/`, `tools/`) is © Rudi Bjørn Rasmussen and released under the
**GNU General Public License v3.0 or later** – see [`LICENSE`](LICENSE). You may use, study, share and change it;
if you distribute a modified version, it must stay under the GPL with its source available.

Third-party parts keep their own licences (see `CREDITS.txt` and `licenses/`):

- `lib/three.module.js`, `lib/three.core.js`, `lib/OrbitControls.js` – three.js, MIT
- `lib/opencv.js` – OpenCV 4.10 (custom build), Apache License 2.0
- `lib/UTIF.js` – UTIF.js, MIT · `lib/pako_inflate.min.js` – pako, MIT/Zlib
- `data/` – NASA LRO imagery and elevation data (LROC: NASA/GSFC/Arizona State University; LOLA: NASA/GSFC/MIT), used under
  NASA's media guidelines; feature names from the IAU/USGS Gazetteer of Planetary Nomenclature via DLR CosmoScout VR (CC BY 4.0)
