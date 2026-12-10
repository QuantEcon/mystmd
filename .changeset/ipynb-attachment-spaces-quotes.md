---
'myst-to-ipynb': patch
'myst-cli': patch
---

ipynb export with `images: attachment` now embeds an image whose path has a space (written with `%20`, or in angle brackets) or whose title has a double quote, instead of leaving it as a link to the file. In the attachment's name, each run of characters other than ASCII letters, digits, `.`, `_` and `-` becomes `_` (`my plot.png` is attached as `my_plot.png`, `café.png` as `caf_.png`), so that tools such as nbconvert, which look up the percent-encoded name, find it.
