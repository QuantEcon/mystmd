---
'myst-to-ipynb': patch
---

With `markdown: commonmark`, a `{figure}` of a notebook cell's output (`{figure} #label`) is written as an image of the file the export wrote for the output, such as `![The output.](files/<hash>.png)`, not as an image with an empty URL. Its alt text is the caption without the figure number.
