---
title: Upgrade a Jupyter Book 1 project
short_title: Upgrade Jupyter Book 1
description: The `myst upgrade` command converts a Jupyter Book 1 project's configuration and its Sphinx and MyST-NB syntax to MyST, and stops on anything it cannot convert.
---

`myst upgrade` converts a Jupyter Book 1 project to the MyST CLI without asking any questions. It moves the configuration in `_config.yml` and `_toc.yml` into a `myst.yml`, and rewrites the Sphinx, MyST-NB and Jupyter Book 1 syntax in the project's Markdown files and notebooks, one rule at a time.

The log counts the changes each rule made, and the JSON report (`--report`) lists each change with its file and line. A construct that a rule recognizes but cannot convert is a **failure**: the upgrade lists every failure, with its file and line, changes no file, and exits with an error. You fix those constructs by hand and run the upgrade again. A second run over an upgraded project changes nothing. A few constructs are neither converted nor reported, see [](#myst-upgrade-limitations).

[`myst init`](#myst-upgrade-init) runs the same upgrade when it finds a Jupyter Book 1 project.

## Run the upgrade

Commit your project first, or work on a copy. Then see what the upgrade would do, without changing any file:

```bash
myst upgrade --dry-run --report upgrade.json
```

When the dry run reports no failures, run the upgrade:

```bash
myst upgrade
```

Then build the project, for example with `myst start`, and check the pages the report lists.

### What is upgraded

The upgrade depends on what the project folder holds:

- **A `_config.yml` and no `myst.yml`:** the full upgrade. The configuration in `_config.yml` and the table of contents in `_toc.yml` become a new `myst.yml` (both files must exist), and the syntax of every document is upgraded. The old files are renamed to `._config.yml.bak` and `._toc.yml.bak`.
- **A `myst.yml`:** only the syntax of the documents is upgraded, as with `--syntax-only`.
- **Neither:** only the syntax of the documents is upgraded.

The documents are the project's `.md` and `.ipynb` files. In a git repository they are the files git tracks, committed or staged, wherever they are, and the untracked files that git does not ignore, apart from untracked files in `_build/` or `node_modules/` and untracked files and folders whose names start with a dot: a tracked file in one of those places is upgraded too. Outside a git repository, they are the files in the folder, apart from those in `_build/` and `node_modules/` and files and folders whose names start with a dot. In a notebook, only the markdown cells are rewritten.

### Options

```{list-table} myst upgrade options
:header-rows: 1
- * Option
  * Effect
- * `--syntax-only`
  * Upgrade only the syntax of the documents, not the configuration. This is the default when the folder has a `myst.yml`.
- * `--dry-run`
  * Report the upgrade without changing any file.
- * `--report <file>`
  * Write a JSON report of every change, failure, skip and notice to `<file>`. The report is written even when the upgrade fails.
- * `--no-backup`
  * Do not keep a copy of each upgraded document. By default, the original of `page.md` is kept beside it as `.page.md.bak`.
```

### What the upgrade reports

The upgrade logs the number of changes each rule made, a summary, and these entries, each as `file:line: [rule] message` (`file:cell N:line: [rule] message` for a notebook, with its cells counted from 0):

failure
: A construct that a rule recognizes but cannot convert. Any failure means that no file is changed, and the command exits with an error.

skip
: A construct that a rule recognizes and leaves as it is on purpose, such as a `{doc}` reference to another project.

note
: Something to check about a change that was made, such as a code cell that now ends with `;`.

notice
: Anything else to know, such as a bibliography file that is not listed in `myst.yml`.

For example:

```text
2 construct(s) could not be upgraded, so no file was changed:
page.md:5: [only] {only} pdf: only "html" and "latex" can be converted
page.md:3: [doc-links] {doc} target "missing-page" is not a document of the project
```

Line numbers refer to the document as it was before the upgrade. The JSON report has the `mode` (`full` or `syntax-only`), `dryRun`, a `summary` with the counts and the changes per rule, the `files` with each of their changes (`rule`, `line`, `cell`, `before`, `after` and `note`), and the lists of `failures`, `skips` and `notices`.

(myst-upgrade-rules)=

## The rules

The rules run in the order below, each on the document as the rules before it left it. The rules that rewrite roles and links never touch code, inline code or comments, and mystmd's own parser decides which lines are code. Some rules do change code on purpose: `notebook-header` and `raw-html` replace whole `{raw}` blocks, the code-cell rules edit a cell's options, and `glue-figure` also edits the code of the cell it labels.

```{list-table} The upgrade rules, in the order they run
:header-rows: 1
- * Rule
  * What it does
- * `unread-directive`
  * Fails on a directive that another rule acts on but that cannot be read: one opened on the line of a list item, inside a blockquote, or never closed. Move its opening fence to a line of its own, or close it. Any other directive is left as it is.
- * `notebook-header`
  * Deletes a `{raw}` block holding the notebook logo header (an element with the id `qe-notebook-header`), with the blank line below it.
- * `only`
  * `{only} html` becomes its content, in place; `{only} latex` is deleted with everything inside it, code and `{raw}` blocks included, keeping one blank line between the lines around it. Fails on any other expression, on an `{only}` with options, and on an `{only}` inside another.
- * `raw-html`
  * A `{raw} html` block that is a single `<iframe>` becomes an `{iframe}` directive with its `src` (character references decoded), `:width: 100%`, and its height and title. A block that is a single `<table>` becomes that HTML, written directly in the Markdown. Fails on any other `{raw}` block, such as `{raw} latex` outside `{only} latex`, on an iframe without a `src`, and on a table that would read back as a code block.
- * `youtube`
  * `{youtube} <id>` becomes `{iframe} https://www.youtube.com/embed/<id>`. Fails on a video with options or content, or an argument that is not a video id.
- * `glue-figure`
  * `{glue:figure} key` becomes a figure that embeds the output of the cell that glued it. See [](#myst-upgrade-glue).
- * `image-scale`
  * `:scale: 50` or `:scale: 50%` on a `{figure}` or `{image}` becomes `:width: 50%`. Skips a scale beside a width (`width`, `w` or `figwidth`) or a height (`height` or `h`), a scale that is not a number, and a decimal one.
- * `contents-depth`
  * `{contents}` with `:depth: 2` becomes `:depth: 1`: Sphinx counts the page title as a level and mystmd counts from the first heading after the directive, so both list the page's sections. A depth of 1, and a `{contents}` without a depth, are left as they are. Skips a `{contents}` with `local`, whose depth already counts as mystmd's does (keep `local`, though mystmd warns about it). Fails on any other depth.
- * `proof-kind`
  * A proof kind written with capitals, `{prf:Theorem}`, becomes `{prf:theorem}`. Skips a capitalized kind that is not a proof kind.
- * `bibliography-argument`
  * `{bibliography} refs.bib` becomes `{bibliography}`: the bibliography files are listed in `project.bibliography` instead. Gives a notice when the project's bibliography is known and lacks a file the directive named.
- * `mystnb-figure`
  * In a `{code-cell}` with a YAML option block, `mystnb: figure: name` becomes `label`, `figure: caption` becomes `caption`, `figure: width` and `image: width` become `width`, and `image: alt` becomes `alt` (see [](#code-cell:alt-width)). Fails on two different widths, an empty alt or an empty, zero or negative width (any other width is copied as written, unchecked), any other `mystnb` key, and a cell that already has the option it would write. Also fails on any `mystnb` metadata on a notebook's code cell, since a notebook's code cells are not rewritten.
- * `hide-output-false`
  * Deletes `:hide-output: false` (or `False`, `FALSE`, unquoted) from a code cell, where it has no effect. Fails on any other value: hide an output with the `hide-output` tag instead.
- * `no-execute-tag`
  * Removes the `no-execute` tag from a code cell's tags, and the `tags` option if it held only that tag.
- * `doc-links`
  * `` {doc}`page` `` becomes `[](./page.md)` and `` {doc}`text <page>` `` becomes `[text](./page.md)`. The target is resolved as Sphinx resolves it: relative to the page, or from the project root when it starts with `/`. Skips a target in another project (one with a `:`, for intersphinx). Fails on a target that is not a `.md` or `.ipynb` file of the project. A link that would follow a `]` is written after `&ZeroWidthSpace;`, which shows nothing, so that the two are not read as one (also in `any-role`).
- * `any-role`
  * `` {any}`label` `` becomes `[](#label)`, and `` {any}`text <label>` `` becomes `[text](#label)`. A label that a URL cannot hold as written (with a space or a parenthesis, say) becomes `{ref}` instead, and a document of the project becomes a link to its file. Skips a target whose prefix is in the intersphinx mapping (`python:str`), and a dotted Python name (`numpy.array`) when the project has an intersphinx mapping. Fails on any other target that is not a label or a document of the project.
- * `label-links`
  * `[text](label)`, a link whose URL is a label of the project, becomes `[text](#label)`, or `` {ref}`text <label>` `` for a label that a URL cannot hold as written. URLs with a scheme, a path, an anchor or a file extension are left as they are. Skips a URL that names a file of the project, such as `page` for `page.md`. Fails on a URL that is neither a label nor a file, and on a link that needs `{ref}` but whose text has markup.
- * `cite-parenthetical`
  * `{cite}` becomes `{cite:p}`, the parenthetical citation that `{cite}` produces in Jupyter Book 1.
- * `glossary`
  * A Sphinx-style `{glossary}` becomes a MyST definition list; each extra term of an entry becomes its own entry that refers to the first. Fails on a glossary that is indented, in a list item for example.
- * `admonition-case`
  * An admonition name written with capitals, `{Note}`, becomes `{note}`. Fails on such an admonition whose fence is indented or quoted.
```

(myst-upgrade-glue)=

### Glued figures

MyST-NB's `glue` stores an output under a key, and `{glue:figure}` places it elsewhere on the page. MyST places a cell's output with a [figure that embeds the cell](./reuse-jupyter-outputs.md) instead, so the `glue-figure` rule rewrites both sides:

````markdown
```{code-cell} python
:tags: [hide-input]
from myst_nb import glue
fig, ax = plt.subplots()
ax.plot([1, 2, 3])
glue("model_fig", fig, display=False)
```

```{glue:figure} model_fig
:name: fig-model

The model's output.
```
````

becomes

````markdown
```{code-cell} python
:label: glue-model_fig
:tags: [hide-input, remove-output]
fig, ax = plt.subplots()
ax.plot([1, 2, 3]);
```

```{figure} #glue-model_fig
:name: fig-model

The model's output.
```
````

In detail:

- The cell that glues the key gets a label: its own `label` (or `name`) if it has one, otherwise `glue-<key>`, or `glue-<page>-<key>` when another page already makes `glue-<key>`.
- `{glue:figure} key` becomes `{figure} #<label>`, keeping its options and caption.
- The `glue(...)` call is removed, and so is `from myst_nb import glue` once no other line of code on the page names `glue`. An indented import is left in place, with a notice.
- A call with `display=False` adds the `remove-output` tag to the cell, so that the output shows once, in the figure: [an embed shows a cell's output even when its own page removes it](#embed-removed-output).
- When the glue call was the cell's last statement, the expression left last ends with `;`, so that its value does not show in the figure, as it did not show before. The change carries a note, and so does a figure whose cell has other statements that may produce output, which the figure now shows too.

The rule fails on a key that is not glued on the page, or is glued or placed more than once there; on a glue call that is indented, whose `display` is not a literal `True` or `False`, or that glues a value which is not a figure made in that cell (or a figure the cell closes); on a cell that glues two figures; on a label that is already taken, or that two pages would both make; and on a cell whose options would not read back as intended. A `{glue:figure}` in a notebook fails too, since its glue call is in a code cell. Other glue roles and directives are left as they are.

(myst-upgrade-config)=

## The configuration

The full upgrade writes a `myst.yml` with `site.template: book-theme` and `site.options.folders: true`, the table of contents from `_toc.yml`, and these settings from `_config.yml`:

```{list-table} Settings carried from _config.yml to myst.yml
:header-rows: 1
- * In `_config.yml`
  * In `myst.yml`
- * `title`, `copyright`
  * `project.title`, `project.copyright`
- * `author`
  * `project.authors`, one per name separated by commas or "and"
- * `logo`, `html.favicon`
  * `site.options.logo`, `site.options.favicon`
- * `exclude_patterns`
  * `project.exclude`
- * `html.analytics.google_analytics_id`, `html.analytics.plausible_analytics_domain`
  * `site.options.analytics_google`, `site.options.analytics_plausible`
- * `repository.url`
  * `project.github`, for a GitHub repository
- * `launch_buttons.binderhub_url` or `launch_buttons.thebe`
  * `project.thebe.binder`
- * `bibtex_bibfiles`
  * `project.bibliography`
- * `sphinx.config.intersphinx_mapping`
  * `project.references`: each `name: [url, inventory]` becomes `name: {url}`. A separate inventory location is dropped, and a mapping with another kind of name or URL is left out, each with a warning.
- * `latex.latex_documents.targetname`
  * A PDF export in `project.exports`
```

(myst-upgrade-init)=

## Upgrading with `myst init`

`myst init`, run in a folder with a `_config.yml` and no `myst.yml`, asks whether to upgrade the Jupyter Book. When you agree, it runs the full upgrade described on this page, with every rule, and logs what it changes. If any rule fails, `myst init` lists the failures and stops with an error, and writes nothing, not even a `.gitignore`. It always keeps the `.<name>.bak` copies, and has no dry run or report: use `myst upgrade` for those.

If the configuration cannot be read (for example, `_toc.yml` is missing), `myst init` reports the error and ignores the Jupyter Book: it upgrades no document, leaves `_config.yml` in place, and writes a new, default `myst.yml`. In a git repository that does not ignore `_build` yet, it also adds `_build` to `.gitignore`.

(myst-upgrade-limitations)=

## Limitations

- An admonition with a capitalized name (`{Note}`) or a Sphinx-style `{glossary}` inside a directive outside mystmd's core set, such as `{exercise}`, `{solution}`, a proof directive, `{tab-set}`/`{tab-item}`, `{card}` or `{grid}`, is neither converted nor reported. Check those by hand.
- A notebook's code cells are not rewritten, so their `mystnb` metadata fails, and so does a `{glue:figure}` in a notebook.
- An iframe always gets `:width: 100%`.
- The upgrade checks syntax, not the result: build the project after upgrading, and check the warnings.
