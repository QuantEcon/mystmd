---
"myst-cli": patch
---

`myst upgrade` now rewrites a `{raw} html` block as a table only when the block is a single `<table>` element and nothing else. A block with sibling tables, with or without other HTML between them (such as a `<script>`), fails the upgrade instead of leaving content that a mystmd site would drop. A table nested inside the single table still becomes HTML.
