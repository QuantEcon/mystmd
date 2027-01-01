---
"myst-cli": patch
---

`myst upgrade` keeps both links when a `{doc}` or `{any}` role follows a `]`: the new link is parted from the bracket with `&ZeroWidthSpace;`.
