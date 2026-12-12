---
'myst-to-ipynb': patch
---

ipynb export with `markdown: commonmark` writes a citation as its rendered text, not ``{cite}`undefined` ``; a labelled equation's number as `\tag{N}`, not a `(label)` after the closing `$$`; and a reference to an equation as its number, such as `(1)`.
