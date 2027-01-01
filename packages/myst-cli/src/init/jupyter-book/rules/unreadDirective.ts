import type { UpgradeRule } from '../rule.js';

/**
 * A directive the upgrade cannot read fails, when a rule acts on it
 *
 * The rules find a directive by its fences, so they could not convert or
 * check one opened on the line of a list item or in a blockquote, one left
 * open, or one its list item ends before its closing fence. When one of `rules`
 * names it in its `directives`, the upgrade fails there, and the author moves,
 * closes or indents it; any other is left as it is, and its body is upgraded as
 * the body of a directive the rules can read.
 *
 * @param rules - the rules whose directives are checked
 */
export function unreadDirective(rules: UpgradeRule[]): UpgradeRule {
  const actedOn = (name: string) =>
    rules.some(({ directives }) =>
      directives?.some((directive) =>
        typeof directive === 'string' ? directive === name : directive.test(name),
      ),
    );
  return {
    name: 'unread-directive',
    run(lines, api) {
      api.doc.unread
        .filter(({ name }) => actedOn(name))
        .forEach(({ open, name, cut }) => {
          let problem = 'has no closing fence, so it cannot be upgraded: close it';
          if (!/^\s*(`{3,}|:{3,}|~{3,})/.test(lines[open])) {
            problem =
              'is opened on the line of a list item or in a blockquote, so it cannot ' +
              'be upgraded: move its opening fence to a line of its own, outside any blockquote';
          } else if (cut !== undefined) {
            // No rule has edited the lines yet, so this is the line of the source
            problem =
              `ends at line ${cut + 1}, which is indented less than its list item, so it cannot ` +
              'be upgraded: indent that line and the rest of the directive, or move the ' +
              'directive out of the list';
          }
          api.fail(open, `{${name}} ${problem}`);
        });
    },
  };
}
