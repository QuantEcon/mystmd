---
"myst-cli": patch
---

`myst upgrade` gains a `contents-depth` rule: a Sphinx `{contents}` with `:depth: 2` becomes `:depth: 1`, since docutils counts the page title as a level and mystmd does not; any other depth but 1 fails, and a `local` contents, whose depth already counts as mystmd's does, is left alone.
