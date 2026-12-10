---
'myst-common': patch
'myst-directives': minor
'myst-cli': minor
---

Add a `load` option to `{code-cell}`, as in MyST-NB: the cell's source is read from a file (relative to the page, or to the project root with a leading `/`), shown and executed. A missing file is a `code-cell-loads` error.
