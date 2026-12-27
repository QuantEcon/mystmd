import { mystParse } from 'myst-parser';
import { htmlTransform } from 'myst-transforms';
import { blockBody, blockEnd } from '../blocks.js';
import type { UpgradeRule } from '../rule.js';
import { excerpt } from '../rule.js';
import { isNotebookHeader } from './notebookHeader.js';

// Each shape is recognised only when the body is the whole element and nothing
// else: a body that merely starts with one may carry anything after it.
const IFRAME = /^<iframe\b[^>]*>\s*<\/iframe>$/;
const TABLE = /^<table[\s>][\s\S]*<\/table>$/;

/**
 * Whether the body is a single `<table>` element and nothing else. Parsing the
 * fragment with the same HTML parser mystmd uses tells sibling tables (with or
 * without content between them) apart from one table, nested tables included.
 */
function isSingleTable(html: string): boolean {
  const tree = { type: 'root', children: [{ type: 'html', value: html }] };
  htmlTransform(tree);
  return tree.children.length === 1 && tree.children[0].type === 'table';
}

/**
 * The attributes of an `<iframe>`, as the HTML parser that mystmd uses reads
 * them: by property name (`data-src` is `dataSrc`, not `src`), with their
 * character references decoded (`&amp;` is `&`)
 */
function iframeAttributes(html: string): Record<string, unknown> {
  let attributes: Record<string, unknown> = {};
  htmlTransform(
    { type: 'root', children: [{ type: 'html', value: html }] },
    {
      htmlHandlers: {
        iframe(_, node) {
          attributes = node.properties;
          return undefined;
        },
      },
    },
  );
  return attributes;
}

/**
 * The height of an `<iframe>` as a CSS length: from its style, which takes
 * precedence, or from its `height` attribute, a number of pixels
 */
function iframeHeight(attributes: Record<string, unknown>): string | undefined {
  const declared = String(attributes.style ?? '')
    .split(';')
    .map((declaration) => /^\s*height\s*:\s*(.*?)\s*$/i.exec(declaration)?.[1])
    .filter((value) => value)
    .pop();
  if (declared) return declared;
  const height = String(attributes.height ?? '').trim();
  return /^\d+(?:\.\d+)?$/.test(height) ? `${height}px` : height || undefined;
}

/**
 * The `{raw} html` blocks other than the notebook header: an `<iframe>`
 * becomes the `{iframe}` directive, with its src, height and title, and a
 * `<table>` becomes plain HTML in the
 * Markdown, which mystmd turns into a table
 *
 * Any other `{raw}` block fails: a mystmd site shows no `raw` node (only the
 * tex and typst exports write `{raw} latex` and `{raw} typst`), so it has to
 * be rewritten by hand. So does a table that would not read back as HTML.
 */
export const rawHtml: UpgradeRule = {
  name: 'raw-html',
  directives: ['raw'],
  run(lines, api) {
    api.doc.blocks
      .filter((block) => block.name === 'raw')
      .forEach((block) => {
        const body = blockBody(lines, block);
        // The notebook header has its own rule
        if (isNotebookHeader(body)) return;
        const format = block.argument.trim();
        const html = body.join('\n').trim();
        const end = blockEnd(block);
        const before = excerpt(lines.slice(block.open, end));
        if (format === 'html' && IFRAME.test(html)) {
          const attributes = iframeAttributes(html);
          // A URL drops its tabs and line breaks, as a browser drops them
          const src = String(attributes.src ?? '')
            .replace(/[\t\n\r]/g, '')
            .trim();
          if (!src) {
            api.fail(block.open, `{raw} html iframe with no src: rewrite it by hand`);
            return;
          }
          const height = iframeHeight(attributes);
          const title = String(attributes.title ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          // The width is 100%, as mystmd gives an <iframe> written in the
          // Markdown; the height and the title carry over to the directive's
          // options. Other attributes, such as loading or a border, have none.
          const replacement = [
            `${block.indent}${block.marker}{iframe} ${src}`,
            `${block.indent}:width: 100%`,
            ...(height ? [`${block.indent}:height: ${height}`] : []),
            ...(title ? [`${block.indent}:title: ${title}`] : []),
            `${block.indent}${block.marker}`,
          ];
          api.change(block.open, before, excerpt(replacement));
          api.replace(block.open, end, replacement);
          return;
        }
        if (format === 'html' && TABLE.test(html) && isSingleTable(html)) {
          // An HTML block runs on until a blank line, so the table keeps blank
          // lines around it, or the Markdown beside it is swallowed
          const replacement = [...body];
          while (replacement.length && !replacement[0].trim()) replacement.shift();
          while (replacement.length && !replacement[replacement.length - 1].trim()) {
            replacement.pop();
          }
          const tableLines = [...replacement];
          // Indented four spaces, or after a blank line, its rows would read as
          // a code block: mystmd's site would show the HTML source
          const tree = mystParse(
            tableLines
              .map((line) =>
                line.startsWith(block.indent) ? line.slice(block.indent.length) : line,
              )
              .join('\n'),
          );
          if (tree.children.some((node) => node.type !== 'html')) {
            api.fail(
              block.open,
              `{raw} html table would not read back as HTML (it is indented, or a blank line inside it is followed by an indented line): rewrite it by hand`,
            );
            return;
          }
          if (block.open > 0 && lines[block.open - 1].trim()) replacement.unshift('');
          if (end < lines.length && lines[end].trim()) replacement.push('');
          api.change(block.open, before, excerpt(tableLines));
          api.replace(block.open, end, replacement);
          return;
        }
        api.fail(
          block.open,
          `{raw} ${format || '(no format)'} is neither the notebook header, an HTML table nor an iframe: rewrite it by hand`,
        );
      });
  },
};
