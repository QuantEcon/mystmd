/**
 * CommonMark AST pre-transform for myst-to-ipynb
 *
 * Converts MyST-specific AST nodes into their CommonMark-equivalent AST nodes
 * so that `writeMd` from `myst-to-md` produces plain CommonMark output
 * compatible with vanilla Jupyter Notebook, JupyterLab, and Google Colab.
 *
 * This transform is applied before `writeMd` is called for each markdown cell.
 * It walks the AST tree and replaces MyST directive/role nodes with standard
 * mdast nodes that `writeMd` already handles natively.
 */

import type { GenericNode, GenericParent } from 'myst-common';
import { toText } from 'myst-common';
import { buildRowTex, scanMathRows, unnestTransform } from 'myst-transforms';
import { select, selectAll } from 'unist-util-select';

/**
 * Capitalize the first letter of a string.
 */
function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Convert an admonition node to a blockquote with bold title.
 *
 * Input:  { type: 'admonition', kind: 'note', children: [admonitionTitle, ...content] }
 * Output: { type: 'blockquote', children: [paragraph(bold(title)), ...content] }
 */
function transformAdmonition(node: GenericNode): GenericNode {
  const kind = node.kind ?? 'note';
  const titleNode = node.children?.find((c: GenericNode) => c.type === 'admonitionTitle');
  const titleText = titleNode ? toText(titleNode) : capitalize(kind);
  const contentChildren =
    node.children?.filter((c: GenericNode) => c.type !== 'admonitionTitle') ?? [];
  return {
    type: 'blockquote',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'strong', children: [{ type: 'text', value: titleText }] }],
      },
      ...contentChildren,
    ],
  };
}

/**
 * Whether TeX has a `\tag` or `\tag*` command, outside a `%` comment.
 * An escaped `\%` does not start a comment, and `\\tag` is a line break and text.
 */
function hasTag(tex: string): boolean {
  for (let i = 0; i < tex.length; i++) {
    if (tex[i] === '%') {
      const end = tex.indexOf('\n', i);
      if (end === -1) return false;
      i = end;
    } else if (tex[i] === '\\') {
      const word = /^[a-zA-Z]+/.exec(tex.slice(i + 1))?.[0];
      if (word === 'tag') return true;
      // A control word, or the one character of a control symbol such as `\%`
      i += word?.length ?? 1;
    }
  }
  return false;
}

/**
 * Convert a math block directive to a raw html node containing `$$...$$`.
 *
 * We use an `html` type node because mdast serializers output its `value`
 * as-is, without escaping underscores or other special characters that
 * commonly appear in LaTeX expressions.
 *
 * A numbered equation carries its number as a `\tag{N}`, as Jupyter has no
 * syntax for a `(label)` after the closing `$$`. The rows of an `align`,
 * `gather` or `alignat` each take their own number, as they do on a site. A
 * subequation of LaTeX's `subequations` is one row of its own `align*`, and its
 * number goes inside that row.
 *
 * Input:  { type: 'math', value: 'E=mc^2', label: 'eq', enumerator: '1' }
 * Output: { type: 'html', value: '$$\nE=mc^2\n\\tag{1}\n$$' }
 */
function transformMathBlock(node: GenericNode): GenericNode {
  let value = node.value ?? '';
  if (node.rows) {
    value = buildRowTex(node.rows, { starred: true, injectTags: true });
  } else if (node.enumerator && node.enumerated !== false && !hasTag(value)) {
    const env = node.kind === 'subequation' ? scanMathRows(value) : undefined;
    if (env?.rows.length === 1) {
      env.rows[0].enumerator = node.enumerator;
      value = buildRowTex(env, { injectTags: true });
    } else {
      // On its own line, so that a trailing `%` comment cannot swallow it
      value = `${value}\n\\tag{${node.enumerator}}`;
    }
  }
  return {
    type: 'html',
    value: `$$\n${value}\n$$`,
  };
}

/**
 * Convert a citation to its rendered text, such as `Ljungqvist & Sargent (2012)`.
 * A citation that did not resolve has no text, so it is written as its key.
 */
function transformCite(node: GenericNode): GenericNode {
  return { type: 'text', value: toText(node) || node.label || '' };
}

/**
 * Convert a citation group to text: `(A; B)` when parenthetical, `A, B` when
 * narrative. Its citations are text by now, as children are transformed first.
 */
function transformCiteGroup(node: GenericNode): GenericNode {
  const narrative = node.kind === 'narrative';
  const text = (node.children ?? []).map((child: GenericNode) => toText(child));
  const joined = text.join(narrative ? ', ' : '; ');
  return { type: 'text', value: narrative ? joined : `(${joined})` };
}

/** The inline nodes of a MyST tree */
const INLINE = new Set([
  'abbreviation',
  'break',
  'cite',
  'citeGroup',
  'crossReference',
  'delete',
  'emphasis',
  'footnoteReference',
  'image',
  'inlineCode',
  'inlineMath',
  'link',
  'mystRole',
  'smallcaps',
  'strong',
  'subscript',
  'superscript',
  'text',
  'underline',
]);

/**
 * Put the inline content of list items and definitions, which may have no paragraph, into
 * one: the Markdown writer would otherwise write each of its nodes as a block of its own.
 */
function wrapInlineContent(node: GenericNode) {
  if (!node.children) return;
  node.children.forEach(wrapInlineContent);
  if (node.type !== 'listItem' && node.type !== 'definitionDescription') return;
  const children: GenericNode[] = [];
  let paragraph: GenericNode | undefined;
  for (const child of node.children) {
    if (!INLINE.has(child.type)) {
      paragraph = undefined;
      children.push(child);
      continue;
    }
    if (!paragraph) {
      paragraph = { type: 'paragraph', children: [] };
      children.push(paragraph);
    }
    paragraph.children?.push(child);
  }
  node.children = children;
}

/**
 * Give blocks and inline content their places before the tree is converted: an embed
 * written mid-sentence holds blocks, which can't stay in its paragraph.
 */
export function prepareBlocks(tree: GenericParent) {
  const inlineEmbed = select(
    'paragraph > embed, listItem > embed, definitionDescription > embed',
    tree,
  );
  unnestTransform(tree, 'paragraph', 'embed');
  wrapInlineContent(tree);
  if (!inlineEmbed) return;
  // Trim the spaces left around the embed, which would be written as `&#x20;`
  (selectAll('paragraph', tree) as GenericNode[]).forEach((paragraph) => {
    const first = paragraph.children?.[0];
    const last = paragraph.children?.[paragraph.children.length - 1];
    if (first?.type === 'text') first.value = first.value?.trimStart();
    if (last?.type === 'text') last.value = last.value?.trimEnd();
  });
}

/** The nodes of a heading whose text the notebook's heading shows as it is */
const PLAIN = new Set([
  'heading',
  'text',
  'emphasis',
  'strong',
  'inlineCode',
  'link',
  'delete',
  'crossReference',
  'cite',
  'citeGroup',
]);

/**
 * The anchor Jupyter gives each heading the notebook writes, by the heading's identifier:
 * its text, with a `-` for each space. Left out are a heading with anything but plain
 * formatting, such as math or a role, whose anchor comes from what it renders, and one
 * with an earlier heading's anchor, where a link would lead to that one.
 */
export function headingAnchors(tree: GenericNode): Map<string, string> {
  const anchors = new Map<string, string>();
  // Headings may share an identifier or an anchor: in both cases the first one has it
  const identifiers = new Set<string>();
  const taken = new Set<string>();
  const visit = (node: GenericNode) => {
    if (node.type === 'block' && (node.visibility === 'remove' || node.visibility === 'hide')) {
      return;
    }
    if (node.type === 'heading') {
      const anchor = toText(node).trim().replace(/ /g, '-');
      const plain = (selectAll('*', node) as GenericNode[]).every((n) => PLAIN.has(n.type));
      if (node.identifier && !identifiers.has(node.identifier) && plain && !taken.has(anchor)) {
        anchors.set(node.identifier, anchor);
      }
      if (node.identifier) identifiers.add(node.identifier);
      taken.add(anchor);
    }
    node.children?.forEach(visit);
  };
  visit(tree);
  return anchors;
}

/**
 * The text of a reference: its own, with the target's `\tag` in place of an equation's
 * number, or the label of a target that was not found.
 */
function referenceText(node: GenericNode): GenericNode[] {
  const label = node.label ?? node.identifier ?? '';
  if (node.tagText) {
    // A tag holding math, such as `$\star$`, is written as it is, for the viewer to render
    return [{ type: node.tagText.includes('$') ? 'html' : 'text', value: node.tagText }];
  }
  if (!node.children?.length) return [{ type: 'text', value: label }];
  if (node.resolved) return node.children;
  return node.children.map((child: GenericNode) =>
    child.type === 'text'
      ? { ...child, value: child.value?.replace(/%s|\{number\}|\{name\}/g, () => label) }
      : child,
  );
}

/**
 * Convert a reference to its text, such as `Figure 1` or `(1)`: a notebook has no anchor
 * for a MyST label. A heading of this notebook is linked to the anchor Jupyter gives it,
 * and a target in another MyST project to its address there.
 */
function transformCrossReference(node: GenericNode, opts?: CommonMarkOptions): GenericNode {
  const children = referenceText(node);
  if (node.remoteBaseUrl) {
    const anchor = node.html_id ?? node.identifier;
    const url = `${node.remoteBaseUrl}${node.url ?? ''}${anchor ? `#${anchor}` : ''}`;
    return { type: 'link', url, children };
  }
  const anchor = node.remote ? undefined : opts?.headingAnchors?.get(node.identifier as string);
  if (anchor) return { type: 'link', url: `#${anchor}`, children };
  return { type: 'root', children };
}

/**
 * A link written as `[](#label)` to a label that was not found would show nothing, so it
 * is written as the label.
 */
function transformLink(node: GenericNode): GenericNode {
  if (node.children?.length || !node.url?.startsWith('#') || node.url === '#') return node;
  return { type: 'text', value: node.url.slice(1) };
}

/**
 * Convert an inline math role to a raw html node with `$...$` delimiters.
 *
 * Input:  { type: 'inlineMath', value: 'E=mc^2' }
 * Output: { type: 'html', value: '$E=mc^2$' }
 *
 * We use an `html` type node so the markdown serializer outputs the value
 * as-is, preventing underscore/backslash escaping in LaTeX expressions.
 * Jupyter's markdown renderer supports `$...$` for inline math natively.
 */
function transformInlineMath(node: GenericNode): GenericNode {
  return { type: 'html', value: `$${node.value ?? ''}$` };
}

/**
 * The image types an output can carry, best first: the raster formats every notebook viewer
 * shows, then SVG. Any other `image/*` type comes after these.
 */
const OUTPUT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'];

/**
 * The file the export wrote for an output's image, as the notebook refers to it: a path
 * relative to the notebook, such as `files/<hash>.png`.
 *
 * An output holds one file per MIME type it was shown as (a plot has its PNG and its
 * `text/plain` repr), so this picks the one image among them, or `undefined` when there is none.
 * The export reads the same file when it embeds the images as attachments.
 */
export function outputImageUrl(output: GenericNode): string | undefined {
  const data = output.jupyter_data?.data;
  if (!data || typeof data !== 'object') return undefined;
  const rank = (mime: string) => {
    const i = OUTPUT_IMAGE_TYPES.indexOf(mime);
    return i === -1 ? OUTPUT_IMAGE_TYPES.length : i;
  };
  const [best] = Object.keys(data)
    .filter((mime) => mime.startsWith('image/') && data[mime]?.path)
    .sort((a, b) => rank(a) - rank(b));
  return best ? data[best].path : undefined;
}

/**
 * A caption's text without its figure number, so `Figure 1: The output.` reads as `The output.`
 */
function captionText(captionNode: GenericNode): string {
  const plain = (node: GenericNode): GenericNode => {
    // Inline math is `$…$` by now, which an alt text doesn't render
    if (node.type === 'html') return { ...node, value: node.value?.replace(/^\$([^$]*)\$$/, '$1') };
    if (!node.children) return node;
    const children = node.children.filter((child: GenericNode) => child.type !== 'captionNumber');
    return { ...node, children: children.map(plain) };
  };
  return toText(plain(captionNode)).trim();
}

/** Whether a caption holds nothing but its figure number, as a subfigure's may */
function isEmptyCaption(node: GenericNode): boolean {
  if (node.type === 'captionNumber') return true;
  if (node.type === 'text') return !node.value?.trim();
  if (node.type !== 'caption' && node.type !== 'paragraph') return false;
  return (node.children ?? []).every(isEmptyCaption);
}

/**
 * Give the images whose alt text was generated from this caption the caption as it now
 * reads: it was generated before citations and references had their text.
 */
function captionAltText(nodes: GenericNode[], captionNode?: GenericNode) {
  const alt = captionNode ? captionText(captionNode) : '';
  if (!alt) return;
  nodes
    .flatMap((node) => selectAll('image', node) as GenericNode[])
    .filter((image) => image.autoAlt)
    .forEach((image) => {
      image.alt = alt;
      delete image.autoAlt;
    });
}

function isOutput(node: GenericNode): boolean {
  return node.type === 'outputs' || node.type === 'output';
}

/** An image of the file the export wrote for each output that is an image */
function outputImages(node: GenericNode, alt: string): GenericNode[] {
  return (selectAll('output', node) as GenericNode[])
    .flatMap((output) => outputImageUrl(output) ?? [])
    .map((url) => ({ type: 'image', url, alt }));
}

/**
 * Convert an `{embed}` to what it copies. The outputs of notebook cells are written as
 * their images (a figure inside the embed already has its own), and a footnote that the
 * copy does not refer to, which may come with the last part of a page, is left out.
 */
function transformEmbed(node: GenericNode): GenericNode {
  const footnotes = new Set(
    (selectAll('footnoteReference', node) as GenericNode[]).map((ref) => ref.identifier),
  );
  const copied = (nodes: GenericNode[]): GenericNode[] =>
    nodes.flatMap((child) => {
      if (child.type === 'footnoteDefinition' && !footnotes.has(child.identifier)) return [];
      if (isOutput(child)) {
        if (child.visibility === 'remove') return [];
        // A figure holding the embed gives these its caption as their alt text
        return outputImages(child, '').map((image) => ({ ...image, autoAlt: true }));
      }
      if (!child.children) return [child];
      return [{ ...child, children: copied(child.children) }];
    });
  return { type: 'root', children: copied(node.children ?? []) };
}

/**
 * Convert a figure container to its content with caption text.
 *
 * Input:  { type: 'container', kind: 'figure', children: [image, caption, legend] }
 * Output: { type: 'image', url: '...', alt: 'caption text' }
 *         followed by caption paragraph if present
 *
 * All of the content is kept, so a figure of several images or subfigures shows each. A
 * figure that embeds a notebook cell holds the cell's `outputs` instead of an image. Each
 * output that is an image is written as an image of the file the export wrote for it, and a
 * figure whose outputs are none (HTML, a widget, an error) is written as its caption alone.
 */
function transformFigure(node: GenericNode): GenericNode {
  const captionNode: GenericNode | undefined = select('caption', node);
  const legendNode: GenericNode | undefined = select('legend', node);

  const alt = captionNode ? captionText(captionNode) : '';
  const hasOutputs = !!select('output', node);
  const parts = (node.children ?? []).filter(
    (child) =>
      child !== captionNode &&
      child !== legendNode &&
      (isOutput(child) || child.visibility !== 'remove'),
  );
  // A placeholder stands in for the outputs, but not beside an image
  const images = (selectAll('image', { type: 'root', children: parts }) as GenericNode[]).filter(
    (image) => !image.placeholder,
  );
  const standIn = !images.length && parts.some((child) => child.placeholder);
  const content = parts.flatMap((child) => {
    if (isOutput(child)) return standIn ? [] : outputImages(child, alt);
    return child.placeholder && !standIn ? [] : [child];
  });
  // A figure with no content and no output keeps the empty URL it always had.
  const children: GenericNode[] =
    content.length || hasOutputs ? content : [{ type: 'image', url: '', alt }];

  // Add caption as a paragraph below the image if present
  if (captionNode?.children?.length && !isEmptyCaption(captionNode)) {
    children.push({
      type: 'paragraph',
      children: [{ type: 'emphasis', children: captionNode.children }],
    });
  }

  // Add legend content as-is
  if (legendNode?.children?.length) {
    children.push(...legendNode.children);
  }
  captionAltText(children, captionNode);

  return { type: 'root', children };
}

/**
 * Convert a table container to its inner table node.
 * The table node is already handled by myst-to-md's GFM table extension.
 */
function transformTableContainer(node: GenericNode): GenericNode {
  const captionNode: GenericNode | undefined = select('caption', node);
  const tableNode: GenericNode | undefined = select('table', node);

  const children: GenericNode[] = [];

  // Add caption as bold paragraph above the table
  if (captionNode?.children?.length) {
    children.push({
      type: 'paragraph',
      children: [{ type: 'strong', children: captionNode.children }],
    });
  }

  if (tableNode) {
    children.push(tableNode);
  }
  captionAltText(children, captionNode);

  return { type: 'root', children };
}

/**
 * Convert an exercise node to a bold header with content.
 *
 * Input:  { type: 'exercise', children: [...] }
 * Output: { type: 'root', children: [paragraph(**Exercise N**), ...content] }
 */
function transformExercise(node: GenericNode): GenericNode {
  const titleNode = node.children?.find((c: GenericNode) => c.type === 'admonitionTitle');
  const titleText = titleNode ? toText(titleNode) : 'Exercise';
  const enumerator = node.enumerator ? ` ${node.enumerator}` : '';
  const contentChildren =
    node.children?.filter((c: GenericNode) => c.type !== 'admonitionTitle') ?? [];

  return {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'strong',
            children: [{ type: 'text', value: `${titleText}${enumerator}` }],
          },
        ],
      },
      ...contentChildren,
    ],
  };
}

/**
 * Convert a solution node to a bold header with content.
 * Solutions are kept by default but can be configured to be dropped.
 */
function transformSolution(node: GenericNode, dropSolutions: boolean): GenericNode | null {
  if (dropSolutions) return null;

  const titleNode = node.children?.find((c: GenericNode) => c.type === 'admonitionTitle');
  const titleText = titleNode ? toText(titleNode) : 'Solution';
  const contentChildren =
    node.children?.filter((c: GenericNode) => c.type !== 'admonitionTitle') ?? [];

  return {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'strong',
            children: [{ type: 'text', value: titleText }],
          },
        ],
      },
      ...contentChildren,
    ],
  };
}

/**
 * Convert a proof-type node (theorem, lemma, definition, etc.) to a bold header.
 *
 * Input:  { type: 'proof', kind: 'theorem', children: [...] }
 * Output: { type: 'root', children: [paragraph(**Theorem N** (Title)), ...content] }
 */
function transformProof(node: GenericNode): GenericNode {
  const kind = node.kind ?? 'proof';
  const titleNode = node.children?.find((c: GenericNode) => c.type === 'admonitionTitle');
  const titleText = titleNode ? ` (${toText(titleNode)})` : '';
  const enumerator = node.enumerator ? ` ${node.enumerator}` : '';
  const contentChildren =
    node.children?.filter((c: GenericNode) => c.type !== 'admonitionTitle') ?? [];

  return {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [
          {
            type: 'strong',
            children: [{ type: 'text', value: `${capitalize(kind)}${enumerator}${titleText}` }],
          },
        ],
      },
      ...contentChildren,
    ],
  };
}

/**
 * Convert a tab-set to just the content of each tab, with tab titles as headings.
 */
function transformTabSet(node: GenericNode): GenericNode {
  const children: GenericNode[] = [];

  for (const tabItem of node.children ?? []) {
    if (tabItem.type === 'tabItem' || tabItem.kind === 'tabItem') {
      // Add tab title as bold paragraph
      if (tabItem.title) {
        children.push({
          type: 'paragraph',
          children: [{ type: 'strong', children: [{ type: 'text', value: tabItem.title }] }],
        });
      }
      // Add tab content
      if (tabItem.children) {
        children.push(...tabItem.children);
      }
    }
  }

  return { type: 'root', children };
}

/**
 * Convert a card to its content with optional title.
 */
function transformCard(node: GenericNode): GenericNode {
  const titleNode = node.children?.find((c: GenericNode) => c.type === 'cardTitle');
  const contentChildren =
    node.children?.filter(
      (c: GenericNode) => !['cardTitle', 'header', 'footer'].includes(c.type),
    ) ?? [];

  const children: GenericNode[] = [];

  if (titleNode) {
    children.push({
      type: 'paragraph',
      children: [
        {
          type: 'strong',
          children: titleNode.children ?? [{ type: 'text', value: toText(titleNode) }],
        },
      ],
    });
  }

  children.push(...contentChildren);

  return { type: 'root', children };
}

/**
 * Convert a grid to its card children (which will be individually transformed).
 */
function transformGrid(node: GenericNode): GenericNode {
  return { type: 'root', children: node.children ?? [] };
}

/**
 * Convert a details/dropdown to a blockquote with summary as title.
 */
function transformDetails(node: GenericNode): GenericNode {
  const summaryNode = node.children?.find((c: GenericNode) => c.type === 'summary');
  const contentChildren = node.children?.filter((c: GenericNode) => c.type !== 'summary') ?? [];

  const titleText = summaryNode ? toText(summaryNode) : 'Details';

  return {
    type: 'blockquote',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'strong', children: [{ type: 'text', value: titleText }] }],
      },
      ...contentChildren,
    ],
  };
}

/**
 * Convert an aside/sidebar/margin to a blockquote.
 */
function transformAside(node: GenericNode): GenericNode {
  const titleNode = node.children?.find((c: GenericNode) => c.type === 'admonitionTitle');
  const contentChildren =
    node.children?.filter((c: GenericNode) => c.type !== 'admonitionTitle') ?? [];

  const children: GenericNode[] = [];

  if (titleNode) {
    children.push({
      type: 'paragraph',
      children: [{ type: 'strong', children: titleNode.children ?? [] }],
    });
  }

  children.push(...contentChildren);

  return { type: 'blockquote', children };
}

/**
 * Convert a code-block directive to a standard fenced code block.
 * (Remove MyST-specific options like label, emphasize-lines, etc.)
 */
function transformCodeBlock(node: GenericNode): GenericNode {
  return {
    type: 'code',
    lang: node.lang,
    value: node.value ?? '',
  };
}

/**
 * Convert an image node to a plain markdown image by stripping
 * directive-specific properties (class, width, align) that cause
 * myst-to-md to render it as a ```{image} directive.
 */
function transformImage(node: GenericNode): GenericNode {
  return {
    type: 'image',
    url: node.url ?? node.urlSource ?? '',
    alt: node.alt ?? '',
    title: node.title,
    // For the figure or table that holds it
    ...(node.placeholder ? { placeholder: true } : {}),
    ...(node.data?.altTextIsAutoGenerated ? { autoAlt: true } : {}),
  };
}

/**
 * Convert an `{iframe}`, which a notebook can't show, to a link to its address: its
 * placeholder image, if it has one, or else its title or the address.
 */
function transformIframe(node: GenericNode): GenericNode | null {
  if (!node.src) return null;
  const images = node.children?.filter((child) => child.type === 'image') ?? [];
  const text = node.title || node.src;
  const children = images.length
    ? images.map((image) => ({ ...image, alt: image.alt || text }))
    : [{ type: 'text', value: text }];
  return { type: 'paragraph', children: [{ type: 'link', url: node.src, children }] };
}

/**
 * Convert a mystDirective node to plain content or remove it.
 */
function transformMystDirective(node: GenericNode): GenericNode | null {
  // If it has children, keep the content
  if (node.children?.length) {
    return { type: 'root', children: node.children };
  }
  // If it has a value, render as a code block
  if (node.value) {
    return { type: 'code', lang: node.lang ?? '', value: node.value };
  }
  return null;
}

/**
 * Convert a mystRole node to plain text.
 */
function transformMystRole(node: GenericNode): GenericNode {
  if (node.children?.length) {
    return { type: 'root', children: node.children };
  }
  return { type: 'text', value: node.value ?? '' };
}

export interface CommonMarkOptions {
  /** Drop solution blocks from output (default: false) */
  dropSolutions?: boolean;
  /** The notebook's heading anchors (`headingAnchors`), for references to them */
  headingAnchors?: Map<string, string>;
}

/** Remove what an `{embed}` copies but does not show, such as code tagged `remove-input` */
function pruneRemoved(node: GenericNode) {
  if (!node.children) return;
  node.children = node.children.filter(
    (child) => child.type === 'outputs' || child.visibility !== 'remove',
  );
  node.children.forEach(pruneRemoved);
}

/**
 * Walk an AST tree and replace MyST-specific nodes with CommonMark equivalents.
 *
 * This modifies the tree in-place by replacing children arrays.
 * Returns the (possibly replaced) root node.
 */
export function transformToCommonMark(tree: GenericNode, opts?: CommonMarkOptions): GenericNode {
  if (tree.type === 'embed') pruneRemoved(tree);

  // Process children recursively (bottom-up so nested directives are handled first)
  if (tree.children) {
    // First, recurse into children
    tree.children = tree.children.map((child: GenericNode) => transformToCommonMark(child, opts));

    // Then, transform this node's children — replacing nodes that need conversion
    const newChildren: GenericNode[] = [];
    for (const child of tree.children) {
      const transformed = transformNode(child, opts);
      if (transformed === null) {
        // Node should be dropped (e.g., solution with dropSolutions=true)
        continue;
      }
      if (transformed.type === 'root' && transformed.children) {
        // Flatten: a root wrapper means multiple replacement nodes
        newChildren.push(...transformed.children);
      } else {
        newChildren.push(transformed);
      }
    }
    tree.children = newChildren;

    // Strip identifier/label from all transformed children to prevent
    // myst-to-md's labelWrapper from adding `(identifier)=\n` prefixes
    // to headings, paragraphs, blockquotes, lists, etc.
    // This runs AFTER transformNode so transforms can still use label/identifier.
    // A footnote's label is its Markdown (`[^a]`, `[^a]: …`), so footnotes keep theirs.
    for (const child of tree.children) {
      if (child.type === 'footnoteReference' || child.type === 'footnoteDefinition') continue;
      delete child.identifier;
      delete child.label;
    }
  }

  return tree;
}

/**
 * Transform a single node if it's a MyST-specific type.
 * Returns the node unchanged if no transformation is needed.
 * Returns null if the node should be removed.
 */
function transformNode(node: GenericNode, opts?: CommonMarkOptions): GenericNode | null {
  switch (node.type) {
    case 'admonition':
      return transformAdmonition(node);
    case 'math':
      return transformMathBlock(node);
    case 'inlineMath':
      return transformInlineMath(node);
    case 'cite':
      return transformCite(node);
    case 'citeGroup':
      return transformCiteGroup(node);
    case 'crossReference':
      return transformCrossReference(node, opts);
    case 'link':
      return transformLink(node);
    case 'iframe':
      return transformIframe(node);
    case 'mathGroup':
      // LaTeX's `subequations`: each of its equations is written in turn
      return { type: 'root', children: node.children ?? [] };
    case 'container':
      if (node.kind === 'figure') return transformFigure(node);
      if (node.kind === 'table') return transformTableContainer(node);
      // code containers — extract the code node
      if (node.kind === 'code') {
        const codeNode = select('code', node);
        return codeNode ? transformCodeBlock(codeNode as GenericNode) : node;
      }
      return node;
    case 'exercise':
      return transformExercise(node);
    case 'solution':
      return transformSolution(node, opts?.dropSolutions ?? false);
    case 'proof':
      return transformProof(node);
    case 'tabSet':
      return transformTabSet(node);
    case 'card':
      return transformCard(node);
    case 'grid':
      return transformGrid(node);
    case 'details':
      return transformDetails(node);
    case 'aside':
      return transformAside(node);
    case 'embed':
      return transformEmbed(node);
    case 'include':
      // Include directives are resolved during transformMdast — their children
      // contain the fully-parsed content from the included file.  Unwrap them
      // so the resolved content is emitted instead of the directive syntax.
      if (node.children?.length) {
        return { type: 'root', children: node.children };
      }
      return null;
    case 'mystDirective':
      return transformMystDirective(node);
    case 'mystRole':
      return transformMystRole(node);
    case 'mystTarget':
      // Drop MyST target labels — they have no CommonMark equivalent
      return null;
    case 'comment':
      // Drop MyST comments (% comment syntax) — not valid in CommonMark
      return null;
    case 'code':
      // Strip extra MyST attributes (class, emphasize-lines, etc.) so myst-to-md
      // renders this as a plain fenced code block instead of a ```{code-block} directive
      return transformCodeBlock(node);
    case 'image':
      // Strip directive-specific properties (class, width, align) so myst-to-md
      // renders this as ![alt](url) instead of a ```{image} directive
      return transformImage(node);
    default:
      return node;
  }
}
