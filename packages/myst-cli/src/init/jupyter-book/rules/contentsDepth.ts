import type { UpgradeRule } from '../rule.js';
import { optionEntries, optionValue } from './options.js';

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
 * no decided equivalent and fails, as does a depth beside `local`: a local
 * contents counts from its own section, as mystmd does, so its depth stands
 * and the author removes `local`, which mystmd does not read.
 */
export const contentsDepth: UpgradeRule = {
  name: 'contents-depth',
  directives: ['contents'],
  run(lines, api) {
    api.doc.blocks
      .filter((block) => block.name === 'contents')
      .forEach((block) => {
        const entries = optionEntries(lines, block).filter((entry) => !entry.nested);
        const depth = entries.find((entry) => entry.key === 'depth');
        if (!depth) return;
        const value = unquote(optionValue(depth.value, block.options.yaml));
        if (value === '1') return;
        if (entries.some((entry) => entry.key === 'local')) {
          api.fail(
            depth.line,
            `{contents} has local and depth ${value}: a local contents counts its depth from its own section, as mystmd does, so keep the depth and delete local by hand (mystmd does not read it)`,
          );
          return;
        }
        if (value !== '2') {
          const reason = /^\d+$/.test(value)
            ? 'only a depth of 2 has a decided mystmd equivalent (a depth of 1)'
            : 'it is not a whole number';
          api.fail(depth.line, `{contents} depth "${depth.value}" cannot be converted: ${reason}`);
          return;
        }
        const before = lines[depth.line];
        const after = before.replace(/^(\s*:?depth:?\s*)(["']?)(\s*)2(\s*)\2/, '$1$2$31$4$2');
        if (after === before) {
          api.fail(
            depth.line,
            `{contents} depth "${depth.value}" cannot be rewritten: edit it by hand`,
          );
          return;
        }
        api.change(depth.line, before, after);
        api.replace(depth.line, depth.line + 1, [after]);
      });
  },
};
