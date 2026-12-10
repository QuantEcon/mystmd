---
'myst-transforms': patch
---

Row-numbered maths: a starred environment (`align*` and friends) is unnumbered even when it carries a label, and a row's `\tag{…}` gives references plain text (`\text{}` and similar unwrapped, one level of parentheses dropped, spacing and dashes resolved), so `{eq}` no longer shows raw LaTeX or doubled parentheses.
