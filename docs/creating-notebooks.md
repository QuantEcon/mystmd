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

(ipynb-commonmark)=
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
- * `` {eq}`label` ``, `` {numref}`label` `` and other references
  * The reference's text, such as `Figure 1`, `(1)`, or `(1a)` for a subequation; a reference to an equation with its own `\tag` shows the tag. A reference to a heading of the notebook links to it, and one into another MyST project links to that project's website. A reference to a label that isn't found shows the label
- * `` {cite}`key` `` and `` {cite:p}`key` `` citations
  * The rendered citation as text, such as `Ljungqvist & Sargent (2012)`, or `(Ljungqvist & Sargent, 2012)`
- * `:::{exercise}` and `:::{solution}` directives
  * **Exercise N** bold headers, and the solution's title in bold
- * `:::{proof:theorem}` directives
  * **Theorem N** bold headers
- * Figures with captions
  * `![alt](url)` with italic caption. A figure of a notebook cell's output (`{figure} #label`) is an image of each of the output's images, with the caption as its alt text; a figure with no image output is its caption alone. A figure of several images or subfigures shows each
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
- * `{embed}` directives
  * The embedded content, converted as above; of a notebook cell, its code and the images of its output
- * `{iframe}` directives
  * A link to the address, or the placeholder image linked to it
- * Footnotes
  * `[^a]` footnotes, as GitHub Flavored Markdown writes them. The renderers of JupyterLab and Google Colab show these as text
- * `(label)=` targets
  * Dropped (no CommonMark equivalent); [references](#ipynb-commonmark) to them are written as above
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
- * `site`
  * A link to the project website's copy of each image, such as `![alt](https://example.org/build/plot-<hash>.png)`
  * Anywhere online, once the website has the images
```

With `markdown: commonmark`, these include the images of a cell's output in a figure or an `{embed}`. Remote images (http/https URLs) and `data:` URLs are left as they are, and a local image that cannot be found is reported as an error.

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

(ipynb-images-site)=
### Images on the website

With `images: site`, a notebook points each local image at the copy that the project's website already serves, so the notebook stays small, needs no other file, and shows its images wherever it is online, as in Google Colab. Set the address the website serves its images from as [`myst_to_ipynb.images_url`](#setting:myst_to_ipynb:images_url) in the project's settings. For a static HTML build (`myst build --html`), that is the website's address followed by `build/`, the folder the build puts the website's images in:

```{code-block} yaml
:filename: myst.yml
project:
  settings:
    myst_to_ipynb:
      images_url: https://example.org/build/
```

```{code-block} yaml
:filename: my-document.md
---
exports:
  - format: ipynb
    images: site
    output: exports/my-document.ipynb
---
```

Each image is written as the address followed by the name the website build gives its copy: the start of the image's name, a hash of its content and its extension, percent-encoded, as in `https://example.org/build/my%20plot-<hash>.png` for `fig/my plot.png`. The name keeps its hash until the image changes, so a notebook keeps its images from one deploy to the next. An image that the website converts to a format browsers show (a TIFF, PDF or EPS to PNG, a MOV or AVI to MP4) points at the converted copy, which assumes the website's build had the tool to convert it (imagemagick, or ffmpeg for video). The website's build doesn't convert an image whose file name has a space or certain punctuation, such as `&` or `(`: the notebook then points at a converted copy the website doesn't have, and the export can't tell. Give the images the website converts plain file names, such as `my-scan.tiff`. An image written without its extension (`fig.*`) is found as the website finds it, which prefers the formats browsers show, videos first: so a notebook can point at an SVG, WebP or AVIF image, or a video, where the other modes give a PNG. With `markdown: commonmark`, a figure of a cell's output points at the website's file for that output, `https://example.org/build/<hash>.png`. Nothing is copied into `files/`, and remote images and `data:` URLs are left as they are. Without `images_url`, `images: site` is reported as an error, and the images are written inline, as by default, `fig.*` included.

A notebook shows only the images the website has:

- The page must be one of the website's pages. An export of a page that isn't, such as a page left out of the table of contents, is reported (rule `ipynb-page-on-site`).
- An image the notebook shows that the website's build doesn't find is reported (rule `ipynb-images-on-site`): a path in Markdown image syntax with a space or a non-ASCII character, which the website's build looks for percent-encoded, or an image found only next to the notebook. So is a figure of a cell's output whose only image is an SVG of up to 25,000 characters, which the website keeps in its page rather than in a file.
- A new or changed image is missing until the website is deployed with it, and a deploy replaces the website's old files, so a notebook saved before an image changed loses that image. Unchanged images keep their address.
- A figure of a cell's output matches the website's file only when the website and the export have the same output: a notebook executed separately for each (`--execute`) can give an output that differs.

Both rules are warnings, which [`error_rules`](#setting:error_rules) can silence or make errors.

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
  * `inline` (default), `attachment`, `reference`, `site`
  * How a notebook holds its local images — as `data:` URLs, as cell attachments, as links to copies in `files/`, or as links to the website's copies (see [](#ipynb-images))
```

Any other value of `markdown` or `images` is reported with a warning, and the default is used.

To open every exported notebook with the same cell, such as a logo header, set [`myst_to_ipynb.header`](#setting:myst_to_ipynb:header) in the project's settings. For `images: site`, set the address of the website's images as [`myst_to_ipynb.images_url`](#setting:myst_to_ipynb:images_url).
