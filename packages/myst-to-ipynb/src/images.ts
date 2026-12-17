/**
 * Embedding a notebook's local images, as `data:` URIs in its cells (`images: inline`)
 * or as cell attachments (`images: attachment`).
 *
 * myst-cli reads the image files and passes their data to `writeIpynb` as
 * `options.imageData`, keyed by each image's url (`collectImageData`). `embedImages`
 * then rewrites the image nodes of each Markdown cell's tree before the tree is written
 * as Markdown, so image syntax shown in code is left alone and every url is written by
 * the Markdown writer itself. This module does no file access.
 */

import type { GenericNode } from 'myst-common';
import { select, selectAll } from 'unist-util-select';
import type { ImageData } from './types.js';

/** A Markdown cell's attachments: name → { MIME type → base64 data } */
export type CellAttachments = Record<string, Record<string, string>>;

/**
 * The properties that make the Markdown writer write an image as an `{image}`
 * directive rather than as `![alt](url)` (`IMAGE_DIRECTIVE_OPTS` in myst-to-md). It
 * looks at the keys present, whatever their values.
 */
const IMAGE_DIRECTIVE_KEYS = ['class', 'width', 'align'];

/**
 * The image types that markdown-it, and so jupyterlab-myst, accepts in a `data:` url of
 * Markdown image syntax. An image of another type, such as SVG, written that way shows as
 * raw text there, so it is written as an HTML `<img>`, which Colab, JupyterLab and
 * jupyterlab-myst all show.
 */
const MARKDOWN_DATA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/**
 * Extract the basename (filename) from a URL or path.
 */
function basename(url: string): string {
  // Strip query string and fragment
  const clean = url.split('?')[0].split('#')[0];
  const parts = clean.split('/');
  return parts[parts.length - 1] || 'image';
}

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name; // Not percent-encoded, e.g. a file name with a literal `%`
  }
}

/**
 * The name of an image's attachment: the image file's name, if given, or the url's
 * basename, decoded (`my%20plot.png` is `my plot.png`). Each run of characters other
 * than ASCII letters, digits, `.`, `_` and `-` becomes `_`, since renderers that
 * percent-encode the url before looking the attachment up (nbconvert) wouldn't find
 * `café.png` or `a<b>.png`. So `café.png` becomes `caf_.png`, and `img(1).png`
 * `img_1_.png`. A name already used in the cell gets `_1`, `_2`, … before its extension.
 */
function attachmentName(url: string, data: ImageData, usedNames: Set<string>): string {
  const base = (data.name ?? decodeName(basename(url))).replace(/[^A-Za-z0-9._-]+/g, '_');
  let name = base;
  let counter = 1;
  while (usedNames.has(name)) {
    const dot = base.lastIndexOf('.');
    name = dot >= 0 ? `${base.slice(0, dot)}_${counter}${base.slice(dot)}` : `${base}_${counter}`;
    counter++;
  }
  usedNames.add(name);
  return name;
}

/** Escape text for an HTML attribute value; `|` too, which would end a table cell */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\|/g, '&#124;');
}

/**
 * Nodes whose children the Markdown writer doesn't write: static directives and roles,
 * written from their own fields (an `{iframe}`'s placeholder image, an `{embed}`'s or
 * `{include}`'s content, a role's value).
 */
const UNWRITTEN_CHILDREN = [
  'iframe',
  'embed',
  'include',
  'mystDirective',
  'mystRole',
  'math',
  'mermaid',
];

function hasDirectiveKeys(image: GenericNode): boolean {
  return Object.keys(image).some((key) => IMAGE_DIRECTIVE_KEYS.includes(key));
}

/**
 * Visit each image of a tree that the Markdown writer writes, with its parent and
 * whether it is written as a directive (or a directive's option) rather than as
 * `![alt](url)`. This follows myst-to-md: a figure is written with its first image
 * that isn't a placeholder as the `{figure}` directive's argument, its placeholder as
 * an option, and its caption's and legend's content as Markdown; its other images are
 * not written.
 */
function visitWrittenImages(
  node: GenericNode,
  parent: GenericNode | undefined,
  visit: (image: GenericNode, parent: GenericNode | undefined, asDirective: boolean) => void,
) {
  if (node.type === 'image') {
    visit(node, parent, hasDirectiveKeys(node));
    return;
  }
  if (UNWRITTEN_CHILDREN.includes(node.type)) return;
  if (node.type === 'block' && (node.visibility === 'remove' || node.visibility === 'hide')) {
    return;
  }
  if (node.type === 'container' && node.kind === 'figure') {
    const images = selectAll('image', node) as GenericNode[];
    const main = images.find((image) => !image.placeholder);
    const placeholder = images.find((image) => image.placeholder);
    const directiveImages = [main, placeholder].filter(Boolean) as GenericNode[];
    for (const image of directiveImages) visit(image, undefined, true);
    const written = [select('caption', node), select('legend', node)] as GenericNode[];
    written.forEach((child) => {
      if (!child) return;
      visitWrittenImages(child, node, (image, imageParent, asDirective) => {
        if (!directiveImages.includes(image)) visit(image, imageParent, asDirective);
      });
    });
    return;
  }
  for (const child of (node.children ?? []) as GenericNode[])
    visitWrittenImages(child, node, visit);
}

/**
 * Embed the local images of one Markdown cell's tree, in place, and return the cell's
 * attachments, if any. Only images that the Markdown writer writes are embedded.
 *
 * - `inline`: an image written as `![alt](url)` gets a `data:` url, or, for a type
 *   jupyterlab-myst doesn't accept there (SVG), becomes an HTML `<img>`. An image written
 *   as a directive, which `markdown: myst` does for an `{image}` with options and for a
 *   `{figure}`, gets the `data:` url as its argument.
 * - `attachment`: an image written as `![alt](url)` points at an attachment of the cell.
 *   A directive can't hold an attachment, so an image written as one keeps its url.
 *
 * An image whose url has no data (a remote image, a `data:` url, a file that wasn't
 * found) keeps its url, and so, in `inline` mode, does a file that isn't an image.
 */
export function embedImages(
  tree: GenericNode,
  mode: 'inline' | 'attachment',
  imageData: Record<string, ImageData>,
): CellAttachments | undefined {
  if (!imageData || Object.keys(imageData).length === 0) return undefined;
  const attachments: CellAttachments = {};
  const usedNames = new Set<string>();
  visitWrittenImages(tree, undefined, (image, parent, asDirective) => {
    const url: string | undefined = image.url || image.urlSource;
    const data = url ? imageData[url] : undefined;
    if (!url || !data) return;
    if (mode === 'attachment') {
      if (asDirective) return;
      const name = attachmentName(url, data, usedNames);
      attachments[name] = { [data.mime]: data.data };
      image.url = `attachment:${name}`;
      delete image.urlSource;
      return;
    }
    // Only an image is shown inline; another file (a PDF, a video) stays a link to its copy
    if (!data.mime.startsWith('image/')) return;
    const dataUrl = `data:${data.mime};base64,${data.data}`;
    if (asDirective || MARKDOWN_DATA_TYPES.includes(data.mime)) {
      image.url = dataUrl;
      // The Markdown writer writes a figure's `urlSource` rather than its `url`
      if (image.urlSource) image.urlSource = dataUrl;
      return;
    }
    // `alt=""`, as `![](url)` gives, marks an image without alt text as decorative
    const alt = ` alt="${escapeHtml(image.alt ?? '')}"`;
    const title = image.title ? ` title="${escapeHtml(image.title)}"` : '';
    const html = `<img src="${dataUrl}"${alt}${title}>`;
    Object.keys(image).forEach((key) => {
      if (key !== 'position') delete image[key];
    });
    image.type = 'html';
    image.value = html;
    joinNextLine(image, parent);
  });
  return Object.keys(attachments).length > 0 ? attachments : undefined;
}

/**
 * Put the text after an HTML image on the image's line. A line that holds only an HTML
 * tag, at the start of a paragraph or list item, opens an HTML block, which runs to the
 * next blank line: the paragraph's following lines would be passed through as HTML, so
 * `**bold**` would show as written. A soft line break and a space render alike.
 */
function joinNextLine(html: GenericNode, parent: GenericNode | undefined) {
  const siblings: GenericNode[] | undefined = parent?.children;
  const next = siblings?.[siblings.indexOf(html) + 1];
  if (next?.type !== 'text' || typeof next.value !== 'string') return;
  if (/^[ \t]*\n/.test(next.value)) next.value = next.value.replace(/^[ \t]*\n[ \t]*/, ' ');
}
