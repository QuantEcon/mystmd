---
'myst-spec': patch
'myst-directives': minor
'myst-cli': minor
---

Add `alt` and `width` options to `{code-cell}` (also read from notebook cell metadata and `#| alt:` / `#| width:`): they go on the cell's `outputs` node, where a theme can apply them to the image outputs, and onto the images that static exports make from those outputs. `myst upgrade` now converts MyST-NB's `mystnb.figure.width`, `mystnb.image.width` and `mystnb.image.alt` to them.
