---
"myst-parser": patch
"myst-transforms": patch
---

A role in the `caption` of a `code-block`, `code-cell` or `literalinclude`, or in the title of a `csv-table`, is now run. Before, `{numref}`, `{ref}` and `{eq}` there printed the bare label, with no warning. The same goes for a plugin directive that has a string body and a parsed argument or option. An unknown role in one of these places now raises an error, as it does elsewhere. A role in a cell's `#| caption:` no longer leaves a `mystRole` node in the page. The code itself, and options that are plain strings such as `filename`, are still left alone.
