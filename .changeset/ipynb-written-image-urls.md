---
'myst-cli': patch
'myst-to-ipynb': patch
'myst-to-md': patch
---

The ipynb export now tells which images a notebook refers to from the urls the Markdown writer writes, not by searching the notebook's text. With `images: site`, `ipynb-images-on-site` no longer misses an image whose url is escaped in Markdown, such as `made(1).png`, or a figure written from another url than the one searched for, and no longer warns about a left-out image whose url is part of another's or appears in the text. `writeMd` and `writeIpynb` take `onImageUrl`, which is called with each image url written.
