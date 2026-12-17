---
title: An image written without its extension
exports:
  - format: ipynb
    output: _build/exports/wildcard.ipynb
  # The project sets no address for the website's images, so this is reported, and
  # `fig/clip.*` is found as by default: the PNG, where the website would take the video
  - format: ipynb
    images: site
    output: _build/exports/wildcard-site.ipynb
---

An image written without its extension, which is both a PNG and a video:

![A clip](fig/clip.*)
