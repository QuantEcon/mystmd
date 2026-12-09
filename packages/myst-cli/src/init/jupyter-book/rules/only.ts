import type { Block } from '../blocks.js';
import { blockBody, blockEnd, scanDocument } from '../blocks.js';
import type { UpgradeRule } from '../rule.js';
import { excerpt } from '../rule.js';

/** A body line at the indent of its block, as markdown-it reads it */
function reindent(line: string, indent: string) {
  if (!line.trim()) return '';
  return line.startsWith(indent) ? line : `${indent}${line.trimStart()}`;
}

/** Whether an ancestor of `block` is `ancestor`, or is a directive of that name */
function hasAncestor(block: Block, ancestor: Block | string) {
  for (let parent = block.parent; parent; parent = parent.parent) {
    if (typeof ancestor === 'string' ? parent.name === ancestor : parent === ancestor) return true;
  }
  return false;
}

/**
 * The lines of a document with every `{only} latex` block blanked, as the
 * `only` rule deletes them, so that the labels they define are not counted
 */
export function withoutLatexOnly(lines: string[]): string[] {
  const result = [...lines];
  scanDocument(lines)
    .blocks.filter((block) => block.name === 'only' && block.argument.trim() === 'latex')
    .forEach((block) => {
      result.fill('', block.open, blockEnd(block));
    });
  return result;
}

/**
 * `{only} html` becomes its body, in place; `{only} latex` is deleted
 *
 * mystmd has no output-format conditionals, and no PDF build from these
 * sources. Any other expression fails.
 */
export const onlyDirective: UpgradeRule = {
  name: 'only',
  directives: ['only'],
  run(lines, api) {
    api.doc.blocks
      .filter((block) => block.name === 'only')
      .forEach((block) => {
        if (hasAncestor(block, 'only')) {
          api.fail(block.open, `{only} inside another {only}: rewrite it by hand`);
          return;
        }
        // Unwrapped, the outer one would leave the inner one to a second run
        if (api.doc.blocks.some((other) => other.name === 'only' && hasAncestor(other, block))) {
          api.fail(block.open, `{only} holding another {only}: rewrite it by hand`);
          return;
        }
        const format = block.argument.trim();
        if (format !== 'html' && format !== 'latex') {
          api.fail(
            block.open,
            `{only} ${format || '(no expression)'}: only "html" and "latex" can be converted`,
          );
          return;
        }
        if (block.options.end > block.options.start) {
          api.fail(block.open, `{only} with options: rewrite it by hand`);
          return;
        }
        const before = excerpt(lines.slice(block.open, blockEnd(block)));
        // The body keeps the block's indent, so that an {only} in a list item stays in it
        const body = blockBody(lines, block).map((line) => reindent(line, block.indent));
        while (body.length && !body[0].trim()) body.shift();
        while (body.length && !body[body.length - 1].trim()) body.pop();
        const start = block.open;
        let end = blockEnd(block);
        if (format === 'latex' || !body.length) {
          // Delete the block, and one of the blank lines that surrounded it;
          // between two lines that are not blank, one blank line stays, so
          // that a paragraph does not join the next one, nor text a table
          const blankBefore = start === 0 || !lines[start - 1].trim();
          const blankAfter = end === lines.length || !lines[end].trim();
          if (end < lines.length && !lines[end].trim() && blankBefore) {
            end += 1;
          }
          api.change(block.open, before, '');
          api.replace(start, end, blankBefore || blankAfter ? [] : ['']);
          return;
        }
        // The fences and the blank lines around the body go, and a body line
        // that is reindented is replaced, each as an edit of its own, so that
        // every body line keeps its source line in what later rules report.
        // The body keeps blank lines around it, so it stays its own block.
        let first = block.bodyStart;
        while (!lines[first].trim()) first += 1;
        const last = first + body.length - 1;
        api.change(block.open, before, excerpt(body));
        api.replace(start, first, start > 0 && lines[start - 1].trim() ? [''] : []);
        body.forEach((line, index) => {
          if (line !== lines[first + index]) api.replace(first + index, first + index + 1, [line]);
        });
        api.replace(last + 1, end, end < lines.length && lines[end].trim() ? [''] : []);
      });
  },
};
