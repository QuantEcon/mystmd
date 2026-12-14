---
title: Notebook images
exports:
  - format: ipynb
    output: _build/exports/index.ipynb
  - format: ipynb
    markdown: commonmark
    output: _build/exports/commonmark.ipynb
  - format: ipynb
    images: attachment
    output: _build/exports/attachment.ipynb
  - format: ipynb
    markdown: commonmark
    images: attachment
    output: _build/embedded/index.ipynb
---

A local image, written twice and once from the project root:

![A plot](fig/plot.png)

![The same plot](/fig/plot.png)

A figure whose path has a space:

```{figure} fig/my plot.png
:label: fig-my-plot

A caption.
```

An image from another folder:

![Root](/img/root.png)
