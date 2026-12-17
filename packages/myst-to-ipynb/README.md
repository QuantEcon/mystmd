# myst-to-ipynb

Convert a MyST AST to Jupyter Notebook (`.ipynb`) format.

Part of the [mystmd](https://github.com/jupyter-book/mystmd) monorepo.

## Features

- **CommonMark markdown** (`markdown: commonmark`, the default in `myst build`) — converts MyST directives/roles to plain CommonMark for Jupyter Notebook, JupyterLab and Google Colab
- **MyST markdown** (`markdown: myst`) — preserves MyST syntax for use with [jupyterlab-myst](https://github.com/jupyter-book/jupyterlab-myst)
- **Inline images** (`images: inline`, the default in `myst build`) — writes local images as `data:` URLs in their cells, for self-contained notebooks that Colab shows too
- **Image attachments** (`images: attachment`) — embeds local images as base64 cell attachments, which Colab doesn't show
- **Images as files** (`images: reference`) — links to copies of local images in a `files/` folder next to the notebook

When `writeIpynb` is called directly, its defaults are `markdown: 'myst'` and `images: 'reference'`; `myst build` passes the image data for `inline` and `attachment` as `imageData`.

## Usage

Configure exports in your page frontmatter:

```yaml
exports:
  - format: ipynb
    output: exports/my-document.ipynb
```

Build with:

```bash
myst build --ipynb
```

See the [Creating Jupyter Notebooks](https://mystmd.org/guide/creating-notebooks) documentation for full details.
