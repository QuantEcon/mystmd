---
title: An SVG image
exports:
  - format: ipynb
    output: _build/exports/svg.ipynb
  - format: ipynb
    markdown: myst
    output: _build/exports/svg-myst.ipynb
---

An SVG image, which CommonMark can only show inline as HTML:

![A <blue> diagram](fig/diagram.svg)

An SVG image starting a paragraph that goes on below it:

![A diagram](fig/diagram.svg)
The diagram is **blue**.

An SVG image with a width:

```{image} fig/diagram.svg
:width: 50%
```
