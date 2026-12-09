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
 * no decided equivalent and fails.
 *
 * A `local` contents is left alone, with a notice: docutils then counts the
 * depth from the directive's own section, as mystmd does, so its depth already
 * means the same (mystmd ignores `local` itself, with a warning).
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
        if (entries.some((entry) => entry.key === 'local')) {
          api.skip(
            depth.line,
            `{contents} has local, so its depth already counts from its own section, as mystmd's does: left untouched. Keep local, though mystmd warns about it: without it, a later upgrade reads the depth as Sphinx's and lowers it`,
          );
          return;
        }
        const value = unquote(optionValue(depth.value, block.options.yaml));
        if (!/^\+?\d+$/.test(value)) {
          api.fail(
            depth.line,
            `{contents} depth "${depth.value}" cannot be converted: it is not a whole number`,
          );
          return;
        }
        if (Number(value) === 1) return;
        if (Number(value) !== 2) {
          api.fail(
            depth.line,
            `{contents} depth "${depth.value}" cannot be converted: only a depth of 2 has a decided mystmd equivalent (a depth of 1)`,
          );
          return;
        }
        const before = lines[depth.line];
        // mystmd reads a `:depth:` option only as a bare number, so it is written bare
        const after = block.options.yaml
          ? before.replace(/^(\s*depth:\s*)(["']?)(\s*)\+?0*2(\s*)\2/, '$1$2$31$4$2')
          : before.replace(/^(\s*:depth:\s*).*$/, '$11');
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
