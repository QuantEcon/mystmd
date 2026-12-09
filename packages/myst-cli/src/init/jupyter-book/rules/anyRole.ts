import type { UpgradeRule } from '../rule.js';
import { relativeUrl, resolveDocument } from './docLinks.js';
import { escapeLinkText, explicitTitle, rewriteRoles } from './inline.js';
import { needsRef } from './labelLinks.js';

/**
 * A dotted Python name, which Sphinx looks up in the inventories without a
 * prefix: `numpy.array`, `a.b.c`, or `~mod.Class` (the `~` shortens the title)
 *
 * A path (`../page`, `./page`) is not one, nor a file name such as `page.md`.
 */
function isPythonObject(target: string): boolean {
  return /^~?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(target) && !/\.(md|ipynb)$/.test(target);
}

/**
 * `{any}`label`` becomes `[](#label)`, and `{any}`text <label>`` `[text](#label)`
 * (or `{ref}`, for a label that a URL cannot carry as written, such as one with a space)
 *
 * When the project's labels are known, a target is resolved in this order:
 * - a label of the project (matched case-insensitively) is converted;
 * - a document of the project becomes a link to the file, as `{doc}` does;
 * - a target with the prefix of an inventory of the project's intersphinx
 *   mapping (`name:rest`) is skipped, as is an unprefixed dotted Python name
 *   (`numpy.array`) when the project has a mapping at all, since Sphinx
 *   resolves those through the inventories, which cannot be checked offline;
 * - anything else, a path or a file name with a dot included, is a broken
 *   reference, and fails.
 *
 * Without the project's labels, every target is converted.
 */
export const anyRole: UpgradeRule = {
  name: 'any-role',
  run(lines, api) {
    const labels = api.context.labels
      ? new Set(api.context.labels.map((label) => label.toLowerCase()))
      : undefined;
    const inventories = new Set(api.context.intersphinx ?? []);
    rewriteRoles(lines, api, (role, line) => {
      if (role.name !== 'any') return undefined;
      const { text, target } = explicitTitle(role.content);
      if (labels && !labels.has(target.toLowerCase())) {
        const prefix = /^([^:]+):(.+)$/.exec(target)?.[1];
        const file = resolveDocument(target, api.context);
        if (file) {
          const url = relativeUrl(api.context.path ?? '', file);
          return `[${text === undefined ? '' : escapeLinkText(text)}](${url})`;
        }
        if (prefix !== undefined && inventories.has(prefix)) {
          api.skip(line, `{any} reference to another project (${target}), left untouched`);
        } else if (isPythonObject(target) && inventories.size) {
          api.skip(
            line,
            `{any} target "${target}" may resolve through the intersphinx inventories, left untouched`,
          );
        } else {
          api.fail(
            line,
            `{any} target "${target}" is neither a label nor a document of the project` +
              (prefix === undefined ? '' : `, and "${prefix}" is not in its intersphinx mapping`),
          );
        }
        return undefined;
      }
      // A label that a URL cannot carry as written (a space, `é`, `%`) is
      // referenced with `{ref}`, which takes the same content
      if (needsRef(target)) return `{ref}${role.raw.slice('{any}'.length)}`;
      return `[${text === undefined ? '' : escapeLinkText(text)}](#${target})`;
    });
  },
};
