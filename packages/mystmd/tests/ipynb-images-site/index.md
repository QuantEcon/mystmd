---
title: Images on the website
exports:
  - format: ipynb
    images: site
    output: _build/exports/index.ipynb
  - format: ipynb
    markdown: myst
    images: site
    output: _build/exports/myst.ipynb
---

A local image, written twice and once from the project root:

![A plot](fig/plot.png)

![The same plot](/fig/plot.png)

A figure whose path has a space and brackets:

```{figure} fig/my plot (1).png
:label: fig-my-plot

A caption.
```

A TIFF, which the website converts to a PNG:

![A scan](fig/scan.tiff)

An image written without its extension, found as the website finds it (the SVG, not the PNG):

![A diagram](fig/diagram.*)

A remote image, left as it is:

![A logo](https://example.org/logo.png)
