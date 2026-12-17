---
'myst-cli': minor
'myst-frontmatter': minor
'myst-common': patch
---

The ipynb export takes a new `images: site`, which points each local image at the copy the project's website serves, at the address set as `settings.myst_to_ipynb.images_url` (an `http` or `https` URL, which gets a `/` added). Each image is written as the address followed by the website's name for its copy, percent-encoded, or the name of the copy the website converts it to; a figure of a cell's output points at the website's file for the output, and nothing is copied into `files/`. An image written without its extension is found as the website finds it. Without an address, `images: site` is reported as an error and the images are written inline. Two new rules warn about what the website doesn't have: `ipynb-page-on-site`, for a page that is not one of the website's pages, and `ipynb-images-on-site`, for an image the website's build doesn't find (such as a percent-encoded path) or an SVG output it keeps in its page. `myst_to_ipynb` settings are now combined key by key, so a page that switches the header off with `header: ''` keeps the project's `images_url`, and a `myst.yml` keeps the keys of a file it `extends:`.
