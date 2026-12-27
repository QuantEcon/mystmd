---
exports:
  - format: ipynb
    output: _build/exports/website.ipynb
  - format: ipynb
    markdown: myst
    output: _build/exports/myst.ipynb
settings:
  myst_to_ipynb:
    site_url: https://example.org/book
---

# Website

[the other page](./other.md)

[](./other.md)

{doc}`other`

[a section](./other.md#sec)

- [the other page](./other.md) in a list
