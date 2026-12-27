---
'myst-to-ipynb': patch
'myst-cli': patch
'myst-transforms': patch
---

ipynb export with `markdown: commonmark`: write references as text (linking only to headings of the notebook and to other MyST projects), show an equation's own `\tag`, keep every image of a figure, and write the content of `{embed}`, `{iframe}` and LaTeX `subequations`.
