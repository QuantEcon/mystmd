import type { Root, Node } from 'myst-spec';
import type { Block, Code } from 'myst-spec-ext';
import type { Plugin } from 'unified';
import type { VFile } from 'vfile';
import type { GenericNode } from 'myst-common';
import type { PageFrontmatter } from 'myst-frontmatter';
import { writeMd } from 'myst-to-md';
import { select } from 'unist-util-select';
import { transformToCommonMark } from './commonmark.js';
import type { CommonMarkOptions } from './commonmark.js';
import { embedImages } from './images.js';
export type { ImageData } from './types.js';
import type { ImageData } from './types.js';

function sourceToStringList(src: string): string[] {
  const lines = src.split('\n').map((s) => `${s}\n`);
  lines[lines.length - 1] = lines[lines.length - 1].trimEnd();
  return lines;
}

/**
 * Strip leading `+++` cell break markers from markdown content.
 * These are MyST-specific block separators that have no meaning in notebooks.
 */
function stripBlockMarkers(md: string): string {
  return md.replace(/^\+\+\+[^\n]*(\n|$)/gm, '');
}

/**
 * A copy of a tree in which every node is a new object. Unlike a JSON copy, it keeps
 * keys whose value is `undefined`, which the Markdown writer looks at: an image with a
 * `width` key, whatever its value, is written as an `{image}` directive.
 */
function copyNodes(node: GenericNode): GenericNode {
  return node.children ? { ...node, children: node.children.map(copyNodes) } : { ...node };
}

export interface IpynbOptions {
  /**
   * Markdown format: 'myst' preserves MyST syntax (the default here), 'commonmark'
   * converts to plain CommonMark. myst-cli's ipynb export defaults to 'commonmark'.
   */
  markdown?: 'myst' | 'commonmark';
  /** Options for CommonMark conversion */
  commonmark?: CommonMarkOptions;
  /**
   * How to write local images: 'reference' keeps their urls (the default here),
   * 'inline' writes their data as `data:` urls in the cells, and 'attachment' as cell
   * attachments. myst-cli's ipynb export defaults to 'inline'.
   *
   * The data comes from `imageData`. Each Markdown cell's image nodes are rewritten by
   * `embedImages()` before the cell is written as Markdown.
   */
  images?: 'reference' | 'inline' | 'attachment';
  /**
   * Map of image url → { mime, data }, for `images: 'inline'` and `'attachment'`.
   * Populated by `collectImageData()` in myst-cli, which walks the image nodes and the
   * outputs of figures and reads their files. Keys are the urls of the image nodes as
   * `writeIpynb` gets them (e.g. './files/plot-<hash>.png').
   */
  imageData?: Record<string, ImageData>;
  /**
   * Markdown written verbatim as the notebook's first cell, such as a logo
   * header (`settings.myst_to_ipynb.header`). It is neither parsed as MyST nor
   * converted to CommonMark, and its images are never embedded. An
   * empty or blank string adds no cell.
   */
  header?: string;
  /**
   * Called with the url of each image the Markdown cells are written with, before any
   * escaping. The header's images are not reported.
   */
  onImageUrl?: (url: string) => void;
}

/**
 * Check whether a node is a code-cell block (i.e. a `{code-cell}` directive
 * that should become a notebook code cell).
 */
function isCodeCellBlock(node: GenericNode): boolean {
  return node.type === 'block' && node.kind === 'notebook-code';
}

/**
 * Check whether a node is an exercise or solution that contains code-cell blocks.
 */
function isGatedNodeWithCodeCells(node: GenericNode, opts?: CommonMarkOptions): boolean {
  if (node.type !== 'exercise' && node.type !== 'solution') return false;
  // Skip solutions that should be dropped — leave intact for transformToCommonMark
  if (node.type === 'solution' && opts?.dropSolutions) return false;
  return node.children?.some(isCodeCellBlock) ?? false;
}

/**
 * Lift code-cell blocks out of exercise/solution nodes that used gated syntax.
 *
 * When gated syntax (`{exercise-start}`/`{exercise-end}`) is used, the
 * `joinGatesTransform` nests all content between the gates — including
 * `{code-cell}` blocks — as children of the exercise/solution node. Then
 * `blockNestingTransform` groups the exercise/solution with neighboring
 * non-block siblings into a single wrapper block. The real AST structure is:
 *
 *   root > block { para, exercise { para, block{code} }, solution { ... }, para }
 *
 * This means code-cell blocks inside exercise/solution never appear as
 * top-level notebook cells; they are absorbed into a single markdown cell.
 *
 * This function walks each block's children, finds exercise/solution nodes
 * that contain code-cell blocks, and splits the block so code cells are
 * emitted as top-level notebook code cells:
 *
 *   BEFORE: block { para, solution { title, para, block{code}, para } }
 *   AFTER:  block { para, solution { title, para } }
 *           block{code}
 *           block { para }
 *
 * When `dropSolutions` is true, solution nodes are left intact so that
 * `transformToCommonMark` can drop them entirely (including their code cells).
 */
function liftCodeCellsFromGatedNodes(root: Root, opts?: CommonMarkOptions): Root {
  const newChildren: Node[] = [];
  let modified = false;

  for (const child of root.children) {
    const c = child as GenericNode;

    // Case 1: exercise/solution directly as root child (e.g. in tests)
    if (isGatedNodeWithCodeCells(c, opts)) {
      modified = true;
      liftFromExerciseSolution(c, newChildren, false);
      continue;
    }

    // Case 2: block containing exercise/solution among its children
    if (
      c.type === 'block' &&
      c.children?.some((ch: GenericNode) => isGatedNodeWithCodeCells(ch, opts))
    ) {
      modified = true;
      splitBlockWithGatedNodes(c, newChildren, opts);
      continue;
    }

    // No gated nodes — keep as-is
    newChildren.push(child);
  }

  if (!modified) return root;
  return { ...root, children: newChildren } as Root;
}

/**
 * Split a single exercise/solution node's children into alternating
 * markdown content and top-level code cells.
 *
 * The first group of markdown content retains the exercise/solution wrapper
 * (for title/enumerator rendering). Subsequent groups become plain content.
 *
 * @param wrapInBlock If true, wraps output groups in block nodes.
 */
function liftFromExerciseSolution(node: GenericNode, output: Node[], wrapInBlock: boolean): void {
  const mdContent: GenericNode[] = [];
  let isFirstGroup = true;

  const flushMarkdown = () => {
    if (mdContent.length === 0) return;
    const content = [...mdContent];
    mdContent.length = 0;

    if (isFirstGroup) {
      // Preserve the exercise/solution wrapper for title rendering
      const wrapper: GenericNode = { ...node, children: content };
      if (wrapInBlock) {
        output.push({ type: 'block', children: [wrapper] } as unknown as Node);
      } else {
        output.push(wrapper as unknown as Node);
      }
      isFirstGroup = false;
    } else {
      if (wrapInBlock) {
        output.push({ type: 'block', children: content } as unknown as Node);
      } else {
        for (const n of content) {
          output.push(n as unknown as Node);
        }
      }
    }
  };

  for (const gatedChild of node.children ?? []) {
    if (isCodeCellBlock(gatedChild)) {
      flushMarkdown();
      output.push(gatedChild as unknown as Node);
    } else {
      mdContent.push(gatedChild);
    }
  }
  flushMarkdown();
}

/**
 * Process a block that contains one or more exercise/solution nodes with
 * embedded code cells, along with other child nodes. Splits the block into
 * multiple top-level blocks and code cells as needed.
 *
 * For non-exercise/solution children, they accumulate in a markdown block.
 * When an exercise/solution with code cells is encountered, the accumulated
 * block is flushed, then the exercise/solution is expanded via
 * liftFromExerciseSolution.
 */
function splitBlockWithGatedNodes(
  block: GenericNode,
  output: Node[],
  opts?: CommonMarkOptions,
): void {
  const pending: GenericNode[] = [];

  const flushPending = () => {
    if (pending.length === 0) return;
    output.push({ type: 'block', children: [...pending] } as unknown as Node);
    pending.length = 0;
  };

  for (const child of block.children ?? []) {
    if (isGatedNodeWithCodeCells(child, opts)) {
      flushPending();
      liftFromExerciseSolution(child, output, true);
    } else {
      pending.push(child);
    }
  }
  flushPending();
}

export function writeIpynb(
  file: VFile,
  node: Root,
  frontmatter?: PageFrontmatter,
  options?: IpynbOptions,
) {
  const markdownFormat = options?.markdown ?? 'myst';

  // Lift code-cell blocks out of gated exercise/solution nodes
  // so they become proper notebook code cells instead of being
  // absorbed into markdown cells.
  node = liftCodeCellsFromGatedNodes(node, options?.commonmark);

  const cells = (node.children as Block[])
    .map((block: Block) => {
      if (block.type === 'block' && block.kind === 'notebook-code') {
        const code = select('code', block) as Code;
        return {
          cell_type: 'code' as const,
          execution_count: null,
          metadata: {},
          outputs: [],
          source: sourceToStringList(code.value),
        };
      }
      // Build the sub-tree for this markdown cell
      let blockTree: any = { type: 'root', children: [block] };
      if (markdownFormat === 'commonmark') {
        blockTree = transformToCommonMark(
          JSON.parse(JSON.stringify(blockTree)),
          options?.commonmark,
        );
      }
      // Embed the cell's local images, on the tree, before it is written as Markdown
      let attachments: Record<string, Record<string, string>> | undefined;
      if ((options?.images === 'inline' || options?.images === 'attachment') && options.imageData) {
        // `transformToCommonMark` already made a copy; don't change the caller's tree
        if (markdownFormat !== 'commonmark') blockTree = copyNodes(blockTree);
        attachments = embedImages(blockTree, options.images, options.imageData);
      }
      // An inline image's `data:` url would pad every cell of its table column to its length
      const mdOpts = {
        tablePipeAlign: options?.images === 'inline' ? false : undefined,
        onImageUrl: options?.onImageUrl,
      };
      const md = writeMd(file, blockTree, undefined, mdOpts).result as string;
      const cleanMd = stripBlockMarkers(md);
      const cell: Record<string, any> = {
        cell_type: 'markdown' as const,
        metadata: {},
        source: sourceToStringList(cleanMd),
      };
      if (attachments) cell.attachments = attachments;
      return cell;
    })
    .filter((cell) => {
      // Remove empty markdown cells (e.g., from dropped mystTarget/comment nodes)
      if (cell.cell_type === 'markdown') {
        const content = cell.source.join('').trim();
        return content.length > 0;
      }
      return true;
    });

  if (options?.header?.trim()) {
    cells.unshift({
      cell_type: 'markdown' as const,
      metadata: {},
      // Split after each newline, so the joined source equals the header exactly.
      source: options.header.split(/(?<=\n)/),
    });
  }

  // Build notebook metadata from frontmatter kernelspec when available
  const languageName =
    frontmatter?.kernelspec?.language ?? frontmatter?.kernelspec?.name ?? 'python';
  const metadata: Record<string, any> = {
    language_info: {
      name: languageName,
    },
  };
  if (frontmatter?.kernelspec) {
    metadata.kernelspec = {
      name: frontmatter.kernelspec.name,
      display_name: frontmatter.kernelspec.display_name,
      language: languageName,
    };
  }

  const ipynb = {
    cells,
    metadata,
    nbformat: 4,
    nbformat_minor: 2,
  };

  file.result = JSON.stringify(ipynb, null, 2);
  return file;
}

const plugin: Plugin<[PageFrontmatter?, IpynbOptions?], Root, VFile> = function (
  frontmatter?,
  options?,
) {
  this.compiler = (node, file) => {
    return writeIpynb(file, node as Root, frontmatter, options);
  };
};

export default plugin;
export type { CommonMarkOptions } from './commonmark.js';
export { outputImageUrl } from './commonmark.js';
export { embedImages } from './images.js';
export type { CellAttachments } from './images.js';
