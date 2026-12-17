---
title: Creating Jupyter Notebooks
description: Export MyST documents to Jupyter Notebook (.ipynb) format, as plain CommonMark with their images inline, or with MyST markdown.
---

You can export MyST documents to Jupyter Notebook (`.ipynb`) format using `myst build`. By default, an exported notebook's Markdown cells are plain CommonMark, with their local images written into the cells, so the notebook works on its own in Jupyter Notebook, JupyterLab and Google Colab. Notebooks for use with [jupyterlab-myst](https://github.com/jupyter-book/jupyterlab-myst) can keep MyST markdown instead.

## Basic usage

Add an `exports` entry with `format: ipynb` to your page frontmatter:

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    output: exports/my-document.ipynb
---
```

Build the notebook with:

```bash
myst build my-document.md --ipynb
```

Or build all ipynb exports in the project:

```bash
myst build --ipynb
```

Each `{code-cell}` becomes a code cell, including one inside a gated exercise or solution, and the content between code cells becomes markdown cells. Code cells are exported with their source and without outputs. The notebook's `kernelspec` metadata comes from the page's `kernelspec` frontmatter.

## CommonMark or MyST markdown

By default, exported notebooks use plain CommonMark in their Markdown cells, which Jupyter Notebook, JupyterLab, nbconvert and Google Colab all show. To keep MyST markdown, for notebooks opened with jupyterlab-myst, set `markdown: myst`:

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    markdown: myst
    output: exports/my-document.ipynb
---
```

Without jupyterlab-myst, MyST syntax shows as raw text. Both kinds of notebook can be built from the same page, with an export for each.

With `markdown: commonmark`, the default, MyST-specific syntax is converted to plain CommonMark equivalents:

```{list-table} CommonMark conversions
:header-rows: 1
- * MyST syntax
  * CommonMark output
- * `:::{note}` admonitions
  * `> **Note**` blockquotes
- * `` {math}`E=mc^2` `` roles
  * `$E=mc^2$` dollar math
- * `$$` math blocks
  * `$$...$$` (preserved), with the number of a numbered equation inside it as `\tag{1}`; the rows of an `align` or `gather` are written as `align*` or `gather*`, with a `\tag` on each numbered row
- * `` {eq}`label` `` references
  * The equation's number as text, such as `(1)`, or `(1a)` for a subequation
- * `` {cite}`key` `` and `` {cite:p}`key` `` citations
  * The rendered citation as text, such as `Ljungqvist & Sargent (2012)`, or `(Ljungqvist & Sargent, 2012)`
- * `:::{exercise}` and `:::{solution}` directives
  * **Exercise N** bold headers, and the solution's title in bold
- * `:::{proof:theorem}` directives
  * **Theorem N** bold headers
- * Figures with captions
  * `![alt](url)` with italic caption. A figure of a notebook cell's output (`{figure} #label`) is an image of each of the output's images, with the caption as its alt text; a figure with no image output is its caption alone
- * Tables with captions
  * The table, with its caption in bold above it
- * Tab sets
  * Bold tab titles with content
- * Cards and grids
  * The cards' content, with their titles in bold
- * Dropdowns and asides
  * `>` blockquotes
- * `{image}` directives
  * `![alt](url)` images; an SVG image written inline is an HTML `<img>` (see [](#ipynb-images))
- * `{code}` directives
  * Fenced code blocks
- * `(label)=` targets
  * Dropped (no CommonMark equivalent), so a link to the target no longer leads to it
- * `% comments`
  * Dropped
```

(ipynb-images)=
## Images

The export's `images` option says how a notebook holds its local images:

```{list-table} Image options
:header-rows: 1
- * `images`
  * The notebook holds
  * Shown by
- * `inline` (default)
  * Each image as a `data:` URL in its cell, such as `![alt](data:image/png;base64,…)`
  * Jupyter Notebook, JupyterLab, Google Colab and jupyterlab-myst
- * `attachment`
  * Each image as a cell attachment, such as `![alt](attachment:plot.png)`
  * Jupyter Notebook, JupyterLab and nbconvert, but not Google Colab
- * `reference`
  * A link to a copy of each image in a `files/` folder next to the notebook, such as `![alt](./files/plot-<hash>.png)`
  * Wherever the `files/` folder goes with the notebook
```

With `markdown: commonmark`, these include the images of a cell's output in a figure. Remote images (http/https URLs) and `data:` URLs are left as they are, and a local image that cannot be found is reported as an error.

### Inline images

With `images: inline`, the default, a notebook needs no other file, so it can be downloaded, uploaded to Google Colab or sent by email. An image is written in Markdown image syntax, or, with `markdown: myst`, as the argument of its `{image}` or `{figure}` directive (`{image} data:image/png;base64,…`). An SVG image in Markdown image syntax is written as an HTML `<img src="data:image/svg+xml;base64,…">` instead, with its alt text and title, since jupyterlab-myst shows an SVG `data:` URL in Markdown image syntax as raw text. With `images: inline`, tables are written without padding their cells, which would otherwise repeat an inline image's URL length in every row of its column. A file that isn't an image, such as a PDF in image syntax, isn't inlined: it stays a link to its copy in `files/`.

An inline image adds about a third to the image's size, is stored again at each use, and shows as base64 in the cell's source while the cell is edited.

### Cell attachments

With `images: attachment`, images are embedded as base64 cell attachments, which keep a cell's source short:

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    images: attachment
    output: exports/my-document.ipynb
---
```

- Image references become `![alt](attachment:filename.png)`, keeping any image title. In the attachment's name, each run of characters other than ASCII letters, digits, `.`, `_` and `-` becomes `_`, as in `my_plot.png` for `my plot.png` and `caf_.png` for `café.png`, so that tools such as nbconvert find it
- Each cell includes an `attachments` field with the image data; an image used twice in a cell is attached twice, the second time as `filename_1.png`
- Image syntax shown in inline code or a code block is left as it is

Attachments are made for images written in Markdown image syntax, which is how `markdown: commonmark` writes figures and images. With `markdown: myst`, figures and images are written as directives, which can't hold attachments: they point at copies in `files/`, as with `images: reference`, so keep that folder with the notebook.

### Images as files

With `images: reference`, a local image is copied into a `files/` folder next to the notebook (`exports/files/` for `output: exports/my-document.ipynb`), and the notebook points at the copy as `./files/…`, so keep that folder with the notebook. The copy is named after the image and a hash of its content, as in `my_plot-<hash>.png` for `fig/my plot.png`, so it keeps its name from one build to the next, and an image written two ways is copied once. A local image that is embedded is not copied.

For the notebook of earlier versions of the export, set `markdown: myst` and `images: reference`.

## Export options

```{list-table} ipynb export options
:header-rows: 1
- * Option
  * Values
  * Description
- * `format`
  * `ipynb`
  * Required — specifies notebook export
- * `output`
  * string
  * Output filename or folder
- * `markdown`
  * `commonmark` (default), `myst`
  * Markdown format for notebook cells
- * `images`
  * `inline` (default), `attachment`, `reference`
  * How a notebook holds its local images — as `data:` URLs, as cell attachments, or as links to copies in `files/` (see [](#ipynb-images))
```

Any other value of `markdown` or `images` is reported with a warning, and the default is used.

To open every exported notebook with the same cell, such as a logo header, set [`myst_to_ipynb.header`](#setting:myst_to_ipynb:header) in the project's settings.
