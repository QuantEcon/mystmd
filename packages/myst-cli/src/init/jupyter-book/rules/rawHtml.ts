import { mystParse } from 'myst-parser';
import { blockBody, blockEnd } from '../blocks.js';
import type { UpgradeRule } from '../rule.js';
import { excerpt } from '../rule.js';
import { isNotebookHeader } from './notebookHeader.js';

// Each shape is recognised only when the body is the whole element and nothing
// else: a body that merely starts with one may carry anything after it.
const IFRAME = /^<iframe\b[^>]*>\s*<\/iframe>$/;
const TABLE = /^<table[\s>][\s\S]*<\/table>$/;
const SRC = /\bsrc\s*=\s*["']([^"']+)["']/;

/**
 * The `{raw} html` blocks other than the notebook header: an `<iframe>`
 * becomes the `{iframe}` directive, and a `<table>` becomes plain HTML in the
 * Markdown, which mystmd turns into a table
 *
 * Any other `{raw}` block fails: a mystmd site shows no `raw` node (only the
 * tex and typst exports write `{raw} latex` and `{raw} typst`), so it has to
 * be rewritten by hand. So does a table that would not read back as HTML.
 */
export const rawHtml: UpgradeRule = {
  name: 'raw-html',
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
          const src = SRC.exec(html);
          if (!src) {
            api.fail(block.open, `{raw} html iframe with no src: rewrite it by hand`);
            return;
          }
          // `:width: 100%` is the only sizing the markup sets that the directive also expresses
          const replacement = [
            `${block.indent}${block.marker}{iframe} ${src[1]}`,
            `${block.indent}:width: 100%`,
            `${block.indent}${block.marker}`,
          ];
          api.change(block.open, before, excerpt(replacement));
          api.replace(block.open, end, replacement);
          return;
        }
        if (format === 'html' && TABLE.test(html)) {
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
