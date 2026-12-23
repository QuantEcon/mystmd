---
"myst-parser": patch
"myst-transforms": patch
---

A role in the `caption` of a `code-block` or `code-cell`, or in the title of a `csv-table`, is now run. Before, `{numref}`, `{ref}` and `{eq}` there printed the bare label, with no warning. An unknown role in one of these places now raises an error, as it does elsewhere. Roles in options and bodies that are plain strings, such as `filename` or the code itself, are still left alone.
