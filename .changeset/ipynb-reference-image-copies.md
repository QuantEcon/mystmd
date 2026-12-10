---
'myst-cli': patch
---

ipynb export with `images: reference` (the default) copies a page's local images into the export's `files/` folder, next to the notebook, and points the notebook at the copies, instead of keeping paths that lead nowhere from where the notebook is written. Remote images and `data:` URLs are left as they are.
