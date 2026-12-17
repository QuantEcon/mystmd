---
settings:
  myst_to_ipynb:
    images_url: https://example.org/build/
exports:
  - format: ipynb
    images: reference
  - format: ipynb
    output: _build/exports/inline.ipynb
  - format: ipynb
    markdown: commonmark
    images: attachment
    output: _build/exports/attached.ipynb
  - format: ipynb
    images: site
    output: _build/exports/site.ipynb
---

```{figure} #my-cell
:label: fig-out

The output.
```
