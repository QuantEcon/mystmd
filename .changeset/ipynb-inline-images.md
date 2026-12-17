---
'myst-to-ipynb': minor
'myst-cli': minor
'myst-to-md': minor
---

A plain `format: ipynb` export now writes CommonMark (`markdown: commonmark`) with its local images inline (`images: inline`), so the notebook works on its own in Jupyter Notebook, JupyterLab and Google Colab. Set `markdown: myst` and `images: reference` for the notebook of earlier versions. CommonMark drops what it has no equivalent for, such as `(label)=` targets, so a link to one no longer leads to it.

The new `images: inline` writes each local image as a `data:` URL in its cell (with `markdown: commonmark`, including the images of a cell's output in a figure). With `markdown: commonmark`, an SVG image is written as an HTML `<img>`, which jupyterlab-myst shows too; with `markdown: myst`, the `data:` URL is the argument of the image's `{image}` or `{figure}` directive. `images: attachment` now embeds images by rewriting each cell's tree rather than its Markdown, so image syntax shown in code is left alone, an image whose path has `&` or `\` is embedded, and an image the notebook doesn't show (an `{iframe}`'s placeholder, an `{embed}`'s content) gets no attachment. myst-to-ipynb's `embedImagesAsAttachments` is replaced by `embedImages`, which works on a cell's tree. Any other value of `markdown` or `images` is reported with a warning, and the default is used. In inline mode tables are written without padding their cells, which repeated an inline image's length in every row (myst-to-md's `writeMd` takes a new `tablePipeAlign` option), and a file that isn't an image stays a link to its copy. With `markdown: commonmark`, footnotes keep their labels (`[^a]`, which were written `[^]`).
