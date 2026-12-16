---
title: Creating Jupyter Notebooks
description: Export MyST documents to Jupyter Notebook (.ipynb) format with optional CommonMark markdown and embedded images.
---

You can export MyST documents to Jupyter Notebook (`.ipynb`) format using `myst build`. The exported notebooks can use either MyST markdown (for use with [jupyterlab-myst](https://github.com/jupyter-book/jupyterlab-myst)) or plain CommonMark markdown compatible with vanilla Jupyter Notebook, JupyterLab, and Google Colab.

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

## CommonMark markdown

By default, exported notebooks use MyST markdown in their cells. If you need compatibility with environments that don't support MyST (vanilla Jupyter, Colab, etc.), set `markdown: commonmark`:

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    markdown: commonmark
    output: exports/my-document.ipynb
---
```

With `markdown: commonmark`, MyST-specific syntax is converted to plain CommonMark equivalents:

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
  * `![alt](url)` with italic caption. A figure of a notebook cell's output (`{figure} #label`) is an image of the file the export wrote for each image output, such as `./files/<hash>.png`, with the caption as its alt text; a figure with no image output is its caption alone
- * Tables with captions
  * The table, with its caption in bold above it
- * Tab sets
  * Bold tab titles with content
- * Cards and grids
  * The cards' content, with their titles in bold
- * Dropdowns and asides
  * `>` blockquotes
- * `{image}` directives
  * `![alt](url)` images
- * `{code}` directives
  * Fenced code blocks
- * `(label)=` targets
  * Dropped (no CommonMark equivalent), so a link to the target no longer leads to it
- * `% comments`
  * Dropped
```

## Embedding images as cell attachments

By default, exported notebooks reference their images as files. A local image is copied into a `files/` folder next to the notebook (`exports/files/` for `output: exports/my-document.ipynb`), and the notebook points at the copy as `./files/…`, so keep that folder with the notebook. The copy is named after the image and a hash of its content, as in `my_plot-<hash>.png` for `fig/my plot.png`, so it keeps its name from one build to the next, and an image written two ways is copied once. Remote images (http/https URLs) and `data:` URLs are left as they are, and a local image that cannot be found is reported as an error. To create fully self-contained notebooks with images embedded as base64 cell attachments, set `images: attachment`:

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    markdown: commonmark
    images: attachment
    output: exports/my-document.ipynb
---
```

With `images: attachment`:
- Local images are read from disk and base64-encoded, including the image files of a cell's output in a figure
- Image references become `![alt](attachment:filename.png)`, keeping any image title. In the attachment's name, each run of characters other than ASCII letters, digits, `.`, `_` and `-` becomes `_`, as in `my_plot.png` for `my plot.png` and `caf_.png` for `café.png`, so that tools such as nbconvert find it
- Each cell includes an `attachments` field with the image data; an image used twice in a cell is attached twice, the second time as `filename_1.png`
- Remote images (http/https URLs) and `data:` URLs are left as references, and a local image that cannot be found is reported as an error

Attachments are made for images written in Markdown image syntax, which is how `markdown: commonmark` writes figures and images, so use the two options together. With `markdown: myst`, figures and images are written as directives, which can't hold attachments: they point at copies in `files/`, as with `images: reference`, so keep that folder with the notebook. A local image that is embedded is not copied.

This is useful for distributing notebooks, uploading to Google Colab, or sharing via email where external image files may not be available.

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
  * `myst` (default), `commonmark`
  * Markdown format for notebook cells
- * `images`
  * `reference` (default), `attachment`
  * How to handle images — references to copies in `files/`, or embedded attachments
```

To open every exported notebook with the same cell, such as a logo header, set [`myst_to_ipynb.header`](#setting:myst_to_ipynb:header) in the project's settings.
