import type { UpgradeRule } from '../rule.js';
import { optionEntries } from './options.js';

/** An option value without YAML quotes */
function unquote(value: string): string {
  return value
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .trim();
}

/**
 * `{contents}` with `:depth: 2` becomes `:depth: 1`
 *
 * Docutils counts the page title as level 1, so at depth 2 Sphinx lists the
 * page's sections; mystmd counts from the first heading after the directive,
 * so the same list is its depth 1. A depth of 1 is taken as converted already
 * and left alone, so a second run changes nothing; a `{contents}` without a
 * depth lists every level in both and is left alone too. Any other depth has
 * no decided equivalent and fails.
 */
export const contentsDepth: UpgradeRule = {
  name: 'contents-depth',
  directives: ['contents'],
  run(lines, api) {
    api.doc.blocks
      .filter((block) => block.name === 'contents')
      .forEach((block) => {
        const depth = optionEntries(lines, block).find(
          (entry) => !entry.nested && entry.key === 'depth',
        );
        if (!depth) return;
        const value = unquote(depth.value);
        if (value === '1') return;
        if (value !== '2') {
          api.fail(
            depth.line,
            `{contents} depth "${depth.value}" cannot be converted: only a depth of 2 has a decided mystmd equivalent (a depth of 1)`,
          );
          return;
        }
        const before = lines[depth.line];
        const after = before.replace(/^(\s*:?depth:?\s*)(["']?)2\2/, '$1$21$2');
        api.change(depth.line, before, after);
        api.replace(depth.line, depth.line + 1, [after]);
      });
  },
};
