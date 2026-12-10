---
'myst-to-ipynb': patch
'myst-cli': patch
---

ipynb export with `images: attachment` now embeds an image whose path has a space (written with `%20`, or in angle brackets) or whose title has a double quote, instead of leaving it as a link to the file. A space in the attachment's name becomes `_`.
