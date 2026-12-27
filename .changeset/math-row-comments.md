---
'myst-transforms': patch
'myst-to-tex': patch
---

align/gather/alignat rows may end in a `%` comment: the row's `\tag`, `\label` and `\\` are written on a new line, not inside the comment. A commented-out row takes no number, and a commented-out `\nonumber`, `\tag` or `\label` is ignored.
