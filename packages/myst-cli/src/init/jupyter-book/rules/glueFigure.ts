import { load as loadYaml } from 'js-yaml';
import { mystParse } from 'myst-parser';
import { isDeepStrictEqual } from 'node:util';
import type { Block } from '../blocks.js';
import { blockBody, findRoles, proseSegments, scanDocument } from '../blocks.js';
import type { RuleAPI, UpgradeContext, UpgradeRule } from '../rule.js';
import { codeCells, optionEntries } from './options.js';

const GLUE_IMPORT = /^\s*from\s+myst_nb\s+import\s+glue\s*$/;

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A key or a page, as part of a label */
function labelPart(text: string) {
  return text.replace(/[^\w-]/g, '-');
}

/** The label a glued figure gives a cell that has none, before other pages are considered */
function glueLabel(key: string) {
  return `glue-${labelPart(key)}`;
}

/**
 * The label each glued figure of the project would give its cell when the
 * cell has none, by page and by key: `glue-<key>`, or `glue-<page>-<key>`
 * when a page before it, in sorted order, makes the same `glue-<key>`
 * (compared lower-cased, as mystmd matches labels); so a second run, or a
 * run after a failed one, makes the same labels
 *
 * Worked out once for the project, so that the rule can tell when two pages
 * would still make one label, as `a-b.md` and `a/b.md` would.
 */
export function planGlueLabels(
  pages: { path: string; lines: string[] }[],
): Record<string, Record<string, string>> {
  const planned: Record<string, Record<string, string>> = {};
  // The first page, in sorted order, that makes each `glue-<key>`
  const first = new Map<string, string>();
  [...pages]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .filter(({ lines }) => lines.some((line) => line.includes('glue:figure')))
    .forEach(({ path, lines }) => {
      scanDocument(lines)
        .blocks.filter((block) => block.name === 'glue:figure')
        .forEach((block) => {
          const key = block.argument.trim();
          const label = glueLabel(key);
          if (!first.has(label.toLowerCase())) first.set(label.toLowerCase(), path);
          planned[path] = planned[path] ?? {};
          planned[path][key] =
            first.get(label.toLowerCase()) === path
              ? label
              : `glue-${labelPart(path.replace(/\.[^./]*$/, ''))}-${labelPart(key)}`;
        });
    });
  return planned;
}

/**
 * The other pages whose glued figures would make `label` too, in sorted order
 */
function pagesAlsoMaking(label: string, context: UpgradeContext): string[] {
  return Object.entries(context.glueLabels ?? {})
    .filter(
      ([page, labels]) =>
        page !== context.path &&
        Object.values(labels).some((other) => other.toLowerCase() === label.toLowerCase()),
    )
    .map(([page]) => page)
    .sort();
}

/**
 * A one-line `glue("key", value, …)` call; the third group is what follows the value
 */
function glueCall(key: string) {
  return new RegExp(
    `^\\s*glue\\s*\\(\\s*(['"])${escapeRegExp(key)}\\1\\s*,\\s*([^,()]+?)\\s*(?:,\\s*(.*?))?\\s*\\)\\s*$`,
  );
}

type GlueDisplay = { display: boolean } | { error: string };

/**
 * Whether a glue call displays its output, from what follows its value
 */
function glueDisplay(rest: string | undefined): GlueDisplay {
  if (rest === undefined) return { display: true };
  const keyword = /^display\s*=\s*(.*)$/.exec(rest);
  if (!keyword) {
    return { error: `display is given as a positional argument (${rest}), not as display=` };
  }
  if (keyword[1] === 'True') return { display: true };
  if (keyword[1] === 'False') return { display: false };
  return { error: `display=${keyword[1]} is not a literal True or False` };
}

/** A glue call that hides its output */
const HIDDEN_GLUE_CALL = /\bglue\s*\(.*\bdisplay\s*=\s*False\s*\)\s*$/;

const REMOVE_OUTPUT = 'remove-output';

/** Statements that print or display something */
const OUTPUT_CALL = /\b(?:print|display)\s*\(|\.show\s*\(/;

/** Lines that start a statement whose value is not displayed */
const STATEMENT =
  /^(?:import|from|def|class|for|while|if|elif|else|try|except|finally|with|return|raise|assert|del|pass|break|continue|global|nonlocal|async)\b|^[@%!]/;

/**
 * Whether a line is an assignment, `a = …`, `a.b[0] += …` or `a: int = …`: an
 * `=` outside brackets and strings, so that a call with a keyword argument,
 * `ax.legend(loc='best')`, is not one
 */
function isAssignment(text: string): boolean {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#') {
      return false;
    } else if ('([{'.includes(c)) {
      depth++;
    } else if (')]}'.includes(c)) {
      depth--;
    } else if (c === '=' && depth === 0) {
      if (text[i + 1] === '=') return false;
      const prev = text[i - 1];
      // `<=`, `>=` and `!=` compare; `<<=` and `>>=` assign
      if (prev === '!' || ((prev === '<' || prev === '>') && text[i - 2] !== prev)) return false;
      return true;
    }
  }
  return false;
}

/** A line without a trailing comment that holds no quote */
function withoutComment(line: string) {
  return line.replace(/\s*#[^'"]*$/, '');
}

/** The code lines of a cell body, with their indices: not blank, not a comment */
function codeLines(lines: string[]) {
  return lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() && !/^\s*#/.test(line));
}

/** The first and last line of a cell's last statement, if it has one */
function lastStatement(lines: string[]) {
  const code = codeLines(lines);
  const start = code.map(({ line }) => /^[^\s)\]}]/.test(line)).lastIndexOf(true);
  if (start < 0) return undefined;
  return { first: code[start], last: code[code.length - 1] };
}

/** Whether Jupyter displays the value of a cell's last statement */
function displaysValue(statement: NonNullable<ReturnType<typeof lastStatement>>): boolean {
  const first = statement.first.line.trim();
  return !(
    STATEMENT.test(first) ||
    isAssignment(first) ||
    withoutComment(statement.last.line).trimEnd().endsWith(';')
  );
}

/**
 * Whether a cell's statements may produce output: a `print(...)`, a
 * `display(...)`, a `.show()`, a glue call that displays, or a bare expression
 * as its last statement, whose value Jupyter displays
 */
function mayProduceOutput(lines: string[]): boolean {
  const statements = codeLines(lines);
  const shows = ({ line }: { line: string }) =>
    OUTPUT_CALL.test(line) || (callsGlue(line) && !HIDDEN_GLUE_CALL.test(line));
  if (statements.some(shows)) return true;
  const last = lastStatement(lines);
  return !!last && displaysValue(last);
}

/** Whether a line of code calls glue anywhere, as `glue (…)` or `if f: glue(…)` */
function callsGlue(line: string): boolean {
  return !/^\s*#/.test(line) && /\bglue\s*\(/.test(line);
}

/**
 * Whether a line of code other than the import names glue: in a call, or as
 * a value, `partial(glue, display=False)`; not as an attribute or in a comment
 */
function namesGlue(line: string): boolean {
  return (
    !/^\s*#/.test(line) && !GLUE_IMPORT.test(line) && /(?<![\w.])glue\b/.test(withoutComment(line))
  );
}

/** Whether a line of code assigns to `name`, as `fig = …` or `fig, ax = …` */
function assignsTo(line: string, name: string): boolean {
  const target = /^\s*([\w\s.,()[\]]+?)\s*=(?!=)/.exec(line)?.[1];
  // A call is not a target: `plot(fig, color=…)`
  if (!target || /\w\s*\(/.test(target)) return false;
  return new RegExp(`(?:^|[^\\w.])${escapeRegExp(name)}(?![\\w(.])`).test(target);
}

/**
 * Why removing a cell's glue call would leave the figure out of the cell's
 * output, if it would
 *
 * Jupyter shows a figure made in a cell, and not closed, as the cell's
 * output; a figure made in an earlier cell is only shown by the glue call.
 */
function figureNotShown(body: string[], call: number, value: string): string | undefined {
  if (!/^\w+$/.test(value) || !body.slice(0, call).some((line) => assignsTo(line, value))) {
    return `${value} is not a figure made in this cell, so the cell's output would not show it`;
  }
  if (body.some((line) => !/^\s*#/.test(line) && /\.close\s*\(/.test(line))) {
    return `the cell closes a figure, so its output would not show it`;
  }
  return undefined;
}

/** The `:label:` of a code cell, or its alias `:name:`, as an option line or a key */
function cellLabel(lines: string[], block: Block): string | undefined {
  const entries = optionEntries(lines, block).filter((item) => !item.nested);
  const entry =
    entries.find((item) => item.key === 'label') ?? entries.find((item) => item.key === 'name');
  return entry?.value.replace(/^(['"])(.*)\1$/, '$2');
}

function unquote(value: string) {
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

/**
 * Add `tag` to a list written inline, `[a, b]` or `a, b`
 *
 * @returns the new value, or `undefined` when the tag is already in the list
 */
function addToList(value: string, tag: string): string | undefined {
  const bracketed = /^\[(.*)\]$/.exec(value.trim());
  const items = (bracketed ? bracketed[1] : value)
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item);
  if (items.some((item) => unquote(item) === tag)) return undefined;
  const kept = [...items, tag];
  return bracketed ? `[${kept.join(', ')}]` : kept.join(', ');
}

/**
 * Label a code cell, as the first of its options, and add a tag to it
 *
 * Both go in one set of edits, since a rule's edits must not overlap: an
 * existing tag list, as a `:tags:` line or a flow or block list in a `---`
 * block, gets the tag; a cell without tags gets them in its own option form.
 * A tag already there is not added again.
 */
function editCell(
  lines: string[],
  block: Block,
  api: Pick<RuleAPI, 'replace' | 'change'>,
  edits: { label?: string; tag?: string },
) {
  const { label, tag } = edits;
  const yaml = block.options.yaml;
  const anchor = yaml ? block.options.start : block.open;
  const indent = yaml ? /^\s*/.exec(lines[block.options.start + 1] ?? '')![0] : block.indent;
  const prefix = yaml ? '' : ':';
  const inserted: string[] = [];
  if (label) {
    inserted.push(`${indent}${prefix}label: ${label}`);
    api.change(block.open, '', `label: ${label}`);
  }
  if (tag) {
    const entries = optionEntries(lines, block);
    const index = entries.findIndex((entry) => !entry.nested && entry.key === 'tags');
    const entry = entries[index];
    if (!entry) {
      const line = `${indent}${prefix}tags: [${tag}]`;
      inserted.push(line);
      api.change(block.open, '', line.trim());
    } else if (entry.value) {
      const value = addToList(entry.value, tag);
      if (value !== undefined) {
        const before = lines[entry.line];
        const after = `${before.slice(0, before.lastIndexOf(entry.value))}${value}`;
        api.replace(entry.line, entry.line + 1, [after]);
        api.change(entry.line, before, after);
      }
    } else {
      // A YAML block list: the items are the nested lines below the key
      const items: number[] = [];
      for (let k = index + 1; k < entries.length && entries[k].nested; k++) {
        if (/^\s*-\s/.test(lines[entries[k].line])) items.push(entries[k].line);
      }
      const tagged = items.some(
        (line) => unquote(lines[line].replace(/^\s*-\s*/, '').trim()) === tag,
      );
      if (!items.length) {
        const before = lines[entry.line];
        const after = `${before.replace(/\s*$/, '')} [${tag}]`;
        api.replace(entry.line, entry.line + 1, [after]);
        api.change(entry.line, before, after);
      } else if (!tagged) {
        const last = items[items.length - 1];
        const after = `${/^\s*-\s*/.exec(lines[last])![0]}${tag}`;
        api.replace(last, last + 1, [lines[last], after]);
        api.change(last, '', after);
      }
    }
  }
  if (inserted.length) api.replace(anchor, anchor + 1, [lines[anchor], ...inserted]);
}

type LineEdit = Parameters<RuleAPI['replace']>;

/**
 * The options of a code cell as mystmd parses them, after `edits` to its
 * option lines; `undefined` when a YAML option block does not parse
 */
function cellOptions(lines: string[], cell: Block, edits: LineEdit[] = []) {
  const head = lines.slice(cell.open, cell.options.end);
  [...edits]
    .sort(([a], [b]) => b - a)
    .forEach(([start, end, replacement]) => {
      head.splice(start - cell.open, end - start, ...replacement);
    });
  const text = [...head, `${cell.indent}${cell.marker}`]
    .map((line) => (line.startsWith(cell.indent) ? line.slice(cell.indent.length) : line))
    .join('\n');
  return mystParse(text).children[0]?.options as Record<string, unknown> | undefined;
}

/**
 * The tags of a code cell, from its `tags` option as YAML gives it: a list is
 * taken as it is, and a string as mystmd splits it
 */
function tagList(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (Array.isArray(value)) {
    return value.every((item) => typeof item === 'string')
      ? value.map((item) => item.trim())
      : undefined;
  }
  if (typeof value !== 'string') return undefined;
  if (value.startsWith('[') && value.endsWith(']')) {
    try {
      return tagList(loadYaml(value));
    } catch {
      return undefined;
    }
  }
  return value.split(/[,\s]/).filter((item) => item);
}

/**
 * What of a code cell's options would not read back as intended after
 * `edits`, if anything: the label must be the one the figure refers to
 * (`label`, or its alias `name`, as mystmd takes them), the tags those the
 * cell had with `tag` added, and every other option as it was
 */
function misreadOptions(
  lines: string[],
  cell: Block,
  edits: LineEdit[],
  intended: { label: string; tag?: string },
): string | undefined {
  const before = cellOptions(lines, cell) ?? {};
  const after = cellOptions(lines, cell, edits);
  if (!after) return 'they would not parse as YAML';
  const label = after.label ?? after.name;
  if (label === undefined || String(label) !== intended.label) {
    return `the label would be ${JSON.stringify(label ?? null)}, not ${JSON.stringify(intended.label)}`;
  }
  const tags = tagList(before.tags);
  const { tag } = intended;
  const expected = tags && tag && !tags.includes(tag) ? [...tags, tag] : tags;
  if (!expected || !isDeepStrictEqual(tagList(after.tags), expected)) {
    return `the tags would be ${JSON.stringify(after.tags ?? null)}`;
  }
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => key !== 'label' && key !== 'tags' && !isDeepStrictEqual(before[key], after[key]),
  );
  if (changed.length) return `${changed.join(', ')} would change`;
  return undefined;
}

/**
 * A glued figure becomes a figure that embeds the output of a labelled cell
 *
 * The cell that produced the figure gets a label (its own, or `glue-<key>`,
 * or `glue-<page>-<key>` when a page before it in sorted order makes
 * `glue-<key>` too, so that the label is unique in the project; pages that
 * would still make one label each fail),
 * `{glue:figure} key` becomes `{figure} #<label>` with its caption and
 * options, and the `glue(...)` call is removed; so is
 * `from myst_nb import glue` once no other code line of the page names glue,
 * in a call or as a value, unless the import is indented, inside a block of
 * code, where it is left with a notice. A key
 * that is glued nowhere on the page, glued more than once, or used by another
 * glue role or directive fails.
 *
 * When the call has `display=False`, the cell also gets the `remove-output`
 * tag, so that the figure shows once, where the figure places it. A `display`
 * that is not a literal `True` or `False`, or a positional one, fails; so does
 * another glue call in the cell that would display, since the tag would hide
 * it.
 *
 * The figure shows the cell's whole output. So when the call was the cell's
 * last statement, a bare expression left last ends with `;`, as nothing was
 * shown for it before; and a cell with other statements that may produce
 * output gets a note on the figure. A cell whose tags hold a `#` (a YAML
 * comment) fails when it needs the tag. So does a cell whose options, parsed
 * again with its edits made, would not give back its label, its tags with the
 * tag added, and its other options as they were.
 */
export const glueFigure: UpgradeRule = {
  name: 'glue-figure',
  directives: ['glue:figure'],
  run(lines, api) {
    const figures = api.doc.blocks.filter((block) => block.name === 'glue:figure');
    if (!figures.length) return;
    const cells = codeCells(api.doc.blocks);
    // Labels match case-insensitively, as mystmd matches them
    const labels = new Set((api.context.labels ?? []).map((label) => label.toLowerCase()));
    // Every other use of a glue key on the page: roles and other glue directives
    const otherUses = new Map<string, number>();
    proseSegments(lines, api.doc).forEach((segment) => {
      findRoles(segment.text)
        .filter((role) => role.name === 'glue' || role.name.startsWith('glue:'))
        .forEach((role) => {
          const key = role.content.trim();
          otherUses.set(key, (otherUses.get(key) ?? 0) + 1);
        });
    });
    api.doc.blocks
      .filter((block) => block.name?.startsWith('glue') && block.name !== 'glue:figure')
      .forEach((block) => {
        const key = block.argument.trim();
        otherUses.set(key, (otherUses.get(key) ?? 0) + 1);
      });
    const keyCounts = new Map<string, number>();
    figures.forEach((block) => {
      const key = block.argument.trim();
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    });

    const removed = new Set<number>();
    const labelled = new Set<Block>();
    figures.forEach((block) => {
      const key = block.argument.trim();
      if (!key || keyCounts.get(key)! > 1 || otherUses.has(key)) {
        api.fail(
          block.open,
          `{glue:figure} ${key || '(no key)'}: the key is placed more than once on the page; rewrite it by hand`,
        );
        return;
      }
      const pattern = glueCall(key);
      const calls = cells.flatMap((cell) =>
        blockBody(lines, cell)
          .map((line, offset) => ({ cell, line: cell.bodyStart + offset }))
          .filter(({ line }) => pattern.test(lines[line])),
      );
      if (calls.length !== 1) {
        const notebook = api.context.path?.endsWith('.ipynb');
        api.fail(
          block.open,
          calls.length
            ? `{glue:figure} ${key}: the key is glued more than once on the page`
            : notebook
              ? `{glue:figure} ${key}: a notebook's glue calls are in its code cells, which the upgrade does not read; rewrite it by hand`
              : `{glue:figure} ${key}: no glue("${key}", …) call on the page`,
        );
        return;
      }
      const [{ cell, line }] = calls;
      const [, , value, rest] = pattern.exec(lines[line])!;
      // An indented call is inside a block of code, which deleting it could leave empty
      if (/^\s*/.exec(lines[line])![0].length > cell.indent.length) {
        api.fail(line, `glue("${key}", …) is indented, inside a block of code; rewrite it by hand`);
        return;
      }
      const display = glueDisplay(rest);
      if ('error' in display) {
        api.fail(line, `glue("${key}", …): ${display.error}; rewrite it by hand`);
        return;
      }
      if (labelled.has(cell)) {
        api.fail(block.open, `{glue:figure} ${key}: the cell glues another figure too`);
        return;
      }
      const body = blockBody(lines, cell);
      const notShown = figureNotShown(body, line - cell.bodyStart, value);
      if (notShown) {
        api.fail(line, `glue("${key}", ${value}): ${notShown}; rewrite it by hand`);
        return;
      }
      if (!display.display) {
        // remove-output would also hide what another glue call in the cell displays
        const shown = body
          .map((text, offset) => ({ text, index: cell.bodyStart + offset }))
          .filter(
            ({ text, index }) => index !== line && callsGlue(text) && !HIDDEN_GLUE_CALL.test(text),
          );
        if (shown.length) {
          shown.forEach(({ index }) => {
            api.fail(
              index,
              `{glue:figure} ${key}: this glue call displays its output, which the remove-output tag for the figure would hide; rewrite it by hand`,
            );
          });
          return;
        }
      }
      if (!display.display) {
        // In YAML a `#` starts a comment, which would swallow an added tag
        const tags = optionEntries(lines, cell).find((item) => !item.nested && item.key === 'tags');
        if (tags?.value.includes('#')) {
          api.fail(
            tags.line,
            `{glue:figure} ${key}: the cell's tags hold a "#", so remove-output cannot be added safely; rewrite it by hand`,
          );
          return;
        }
      }
      const existing = cellLabel(lines, cell);
      const planned = api.context.path
        ? api.context.glueLabels?.[api.context.path]?.[key]
        : undefined;
      const label = existing ?? planned ?? glueLabel(key);
      if (!existing && labels.has(label.toLowerCase())) {
        api.fail(block.open, `{glue:figure} ${key}: the label ${label} is already taken`);
        return;
      }
      // Each page that would make the label fails, naming the others
      const alsoMaking = existing ? [] : pagesAlsoMaking(label, api.context);
      if (alsoMaking.length) {
        const pages = [api.context.path, ...alsoMaking];
        api.fail(
          block.open,
          `{glue:figure} ${key}: ${pages.slice(0, -1).join(', ')} and ${pages[pages.length - 1]} would each label a cell ${label}; rewrite it by hand`,
        );
        return;
      }
      // The edits to the cell's options, made only once its options, parsed
      // again, give back what the edits intend
      const tag = display.display ? undefined : REMOVE_OUTPUT;
      const replaced: LineEdit[] = [];
      const changed: Parameters<RuleAPI['change']>[] = [];
      editCell(
        lines,
        cell,
        { replace: (...edit) => replaced.push(edit), change: (...edit) => changed.push(edit) },
        { label: existing ? undefined : label, tag },
      );
      const misread = misreadOptions(lines, cell, replaced, { label, tag });
      if (misread) {
        api.fail(
          cell.open,
          `{glue:figure} ${key}: the cell's options would not read back as intended (${misread}); rewrite it by hand`,
        );
        return;
      }
      labels.add(label.toLowerCase());
      // The cell's code as written at the cell's own indent, without the call
      const call = line - cell.bodyStart;
      const code = body.map((text) =>
        text.startsWith(cell.indent) ? text.slice(cell.indent.length) : text,
      );
      const withoutCall = code.map((text, k) => (k === call ? '' : text));
      // With the call gone, the statement before it may become the last one,
      // whose value Jupyter shows, and the figure with it: it gets a `;`, as
      // nothing was shown while the glue call came after it
      const exposed =
        lastStatement(code)?.first.index === call ? lastStatement(withoutCall) : undefined;
      let ended: { index: number; before: string; after: string } | undefined;
      // A print(...), display(...) or .show() has no value to show
      if (exposed && displaysValue(exposed) && !OUTPUT_CALL.test(exposed.first.line)) {
        const k = exposed.last.index;
        const index = cell.bodyStart + k;
        const kept = withoutComment(body[k]);
        if (kept.includes('#')) {
          api.notice(
            index,
            `{glue:figure} ${key}: without the glue call after it, this line's value would be shown in the figure; end it with ";" by hand`,
          );
        } else {
          ended = { index, before: body[k], after: `${kept};${body[k].slice(kept.length)}` };
          withoutCall[k] = `${withoutComment(withoutCall[k])};`;
        }
      }
      const otherOutput = mayProduceOutput(withoutCall)
        ? display.display
          ? 'the cell has other statements that may produce output: the figure shows that output too'
          : 'the cell has other statements that may produce output: remove-output hides it where the cell is, and the figure shows it'
        : undefined;
      changed.forEach((edit) => {
        api.change(...edit);
      });
      replaced.forEach((edit) => {
        api.replace(...edit);
      });
      labelled.add(cell);
      removed.add(line);
      if (ended) {
        api.change(
          ended.index,
          ended.before,
          ended.after,
          'ends with ";" so that its value is not shown in the figure, as it was not shown while the glue call came after it',
        );
        api.replace(ended.index, ended.index + 1, [ended.after]);
      }
      api.change(line, lines[line], '');
      api.replace(line, line + 1, []);
      const before = lines[block.open];
      const after = `${block.indent}${block.marker}{figure} #${label}`;
      api.change(block.open, before, after, otherOutput);
      api.replace(block.open, block.open + 1, [after]);
    });

    if (!removed.size) return;
    // The import goes once no other code line on the page names glue
    const remaining = cells.some((cell) =>
      blockBody(lines, cell).some(
        (line, offset) => !removed.has(cell.bodyStart + offset) && namesGlue(line),
      ),
    );
    if (remaining) return;
    cells.forEach((cell) => {
      blockBody(lines, cell).forEach((line, offset) => {
        if (!GLUE_IMPORT.test(line)) return;
        const index = cell.bodyStart + offset;
        // An indented import is inside a block of code, which deleting it could leave empty
        if (/^\s*/.exec(line)![0].length > cell.indent.length) {
          api.notice(
            index,
            'from myst_nb import glue is indented, inside a block of code, so it is left in place; remove it by hand if nothing needs it',
          );
          return;
        }
        api.change(index, line, '');
        api.replace(index, index + 1, []);
      });
    });
  },
};
