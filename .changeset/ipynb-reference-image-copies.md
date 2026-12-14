---
'myst-cli': patch
'myst-to-ipynb': patch
---

ipynb export copies a page's local images into the export's `files/` folder, next to the notebook, and points the notebook at the copies as `./files/…`, instead of keeping paths that lead nowhere from where the notebook is written (nbconvert strips a leading `files/`, so the `./` keeps the images in its HTML and LaTeX). A copy is named after the image and a hash of its content, so it keeps its name from one build to the next, and its path may have a space or a non-ASCII character. With `images: attachment`, an image that can't be embedded, such as a directive in `markdown: myst`, points at a copy too, and an embedded image keeps its file's name and is not copied. Remote images and `data:` URLs are left as they are, and a local image that cannot be found is an error.
