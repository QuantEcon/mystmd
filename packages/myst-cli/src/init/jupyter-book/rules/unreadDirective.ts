import type { UpgradeRule } from '../rule.js';

/**
 * A directive the upgrade cannot read fails
 *
 * The rules find a directive by its fences, so a directive opened on the line
 * of a list item or in a blockquote, or one left open, could be neither
 * upgraded nor told apart from what follows it. Its lines are left as they
 * are, and the author moves or closes its fences.
 */
export const unreadDirective: UpgradeRule = {
  name: 'unread-directive',
  run(lines, api) {
    api.doc.unread.forEach((line) => {
      api.fail(
        line,
        /^\s*(`{3,}|:{3,}|~{3,})/.test(lines[line])
          ? 'the directive has no closing fence, so it cannot be upgraded: close it'
          : 'the directive is opened on the line of a list item or in a blockquote, so it ' +
              'cannot be upgraded: move its opening fence to a line of its own, outside any blockquote',
      );
    });
  },
};
