import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { createUpgradeReport, upgradeContent } from './syntax.js';
import type { UpgradeContext } from './syntax.js';
import { collectLabels, planGlueLabels } from './rules/index.js';

type TestFile = {
  cases: TestCase[];
};

type ExpectedIssue = {
  line: number;
  rule: string;
  message?: string;
};

type TestCase = {
  title: string;
  /** What the rules know about the project; the page defaults to `page.md` */
  context?: UpgradeContext;
  source: string;
  /** The upgraded document, or nothing when the document is unchanged */
  result: string | undefined;
  /** Each failure, with its line in the source; none when not given */
  failures?: ExpectedIssue[];
  /** Each skip, with its line in the source; none when not given */
  skips?: ExpectedIssue[];
  /** Each notice, with its line in the source; none when not given */
  notices?: ExpectedIssue[];
  /** Each change that carries a note, with its line in the source; none when not given */
  notes?: ExpectedIssue[];
};

const file = 'syntax.yml';

const testYaml = fs.readFileSync(path.join(__dirname, file)).toString();
const cases = (yaml.load(testYaml) as TestFile).cases;

function expectIssues(actual: { line: number; rule: string; message: string }[], expected = []) {
  expect(actual.length).toBe(expected.length);
  expected.forEach(({ line, rule, message }: ExpectedIssue, index: number) => {
    expect(actual[index]).toMatchObject({ line, rule });
    if (message) expect(actual[index].message).toContain(message);
  });
}

describe('upgradeSyntax', () => {
  test.each(cases.map((c): [string, TestCase] => [c.title, c]))(
    '%s',
    async (_, { context, source, result, failures, skips, notices, notes }) => {
      const pageContext = { path: 'page.md', ...context };
      const sourceLines = source.split(/\r\n|\r|\n/);
      const resultLines = result?.split(/\r\n|\r|\n/);
      const report = createUpgradeReport();
      const transformedLines = await upgradeContent([...sourceLines], {
        context: pageContext,
        report,
      });
      expect(transformedLines).toEqual(resultLines);
      expectIssues(report.failures, failures as any);
      expectIssues(report.skips, skips as any);
      expectIssues(report.notices, notices as any);
      expectIssues(
        report.changes
          .filter((change) => change.note)
          .map((change) => ({ ...change, message: change.note! })),
        notes as any,
      );
      if (resultLines) {
        // Every rule is idempotent: the upgraded document upgrades to itself
        const again = createUpgradeReport();
        expect(
          await upgradeContent([...resultLines], { context: pageContext, report: again }),
        ).toBeUndefined();
        expect(again.failures.length).toBe(failures?.length ?? 0);
      }
    },
  );
});

describe('upgradeContent', () => {
  test('reports the source line of a change after a rule rewrote the whole document', async () => {
    const source = [
      ':::{glossary}',
      'foo',
      '  bar',
      ':::',
      '',
      'Text.',
      '',
      ':::{Note}',
      'A note.',
      ':::',
    ];
    const report = createUpgradeReport();
    await upgradeContent(source, { context: { path: 'page.md' }, report });
    expect(report.changes.map(({ rule, line }) => ({ rule, line }))).toEqual([
      { rule: 'glossary', line: 1 },
      { rule: 'admonition-case', line: 8 },
    ]);
  });
  // Not a case in syntax.yml: upgrading the result again would need the
  // project's labels collected again, with the label the first figure added
  test('takes the label made for a glued figure, for the figures after it', async () => {
    const source = [
      '```{code-cell} ipython3',
      'fig = plt.figure()',
      'glue("a.b", fig)',
      '```',
      '',
      '```{code-cell} ipython3',
      'fig = plt.figure()',
      'glue("a-b", fig)',
      '```',
      '',
      '```{glue:figure} a.b',
      '```',
      '',
      '```{glue:figure} a-b',
      '```',
    ];
    const report = createUpgradeReport();
    const result = await upgradeContent([...source], { context: { path: 'page.md' }, report });
    expect(result?.slice(0, 4)).toEqual([
      '```{code-cell} ipython3',
      ':label: glue-a-b',
      'fig = plt.figure()',
      '```',
    ]);
    expect(result?.slice(-5)).toEqual([
      '```{figure} #glue-a-b',
      '```',
      '',
      '```{glue:figure} a-b',
      '```',
    ]);
    expect(report.failures).toMatchObject([
      {
        line: 14,
        rule: 'glue-figure',
        message: expect.stringContaining('glue-a-b is already taken'),
      },
    ]);
  });

  test('fails on a mixed-case admonition name it cannot rewrite, and reports only its changes', async () => {
    const source = [
      ':::{Warning}',
      'Careful.',
      ':::',
      '',
      '> ```{Note}',
      '> A note.',
      '> ```',
      '',
      '- An item',
      '',
      '  :::{Tip}',
      '  A tip.',
      '  :::',
      '',
      '- :::{Caution}',
      '  Mind.',
      '  :::',
    ];
    const report = createUpgradeReport();
    const result = await upgradeContent(source, { context: { path: 'page.md' }, report });
    expect(result).toEqual([':::{warning}', ...source.slice(1)]);
    expect(report.changes.map(({ rule, line }) => ({ rule, line }))).toEqual([
      { rule: 'admonition-case', line: 1 },
    ]);
    expect(report.failures.map(({ rule, line }) => ({ rule, line }))).toEqual([
      { rule: 'admonition-case', line: 5 },
      { rule: 'admonition-case', line: 11 },
      { rule: 'admonition-case', line: 15 },
    ]);
    expect(report.failures[0].message).toContain('write {note}');
  });
});

describe('collectLabels', () => {
  test('counts a (label)= target only when mystmd takes it for one', () => {
    const source = [
      '(intro)=',
      '# Intro',
      '',
      '(sec:a.b/c-1_2+@*|<>)=',
      '',
      '(café-eq)=',
      '',
      '(50%)=',
      '',
      '(x[1])=',
      '',
      `(${'x'.repeat(101)})=`,
      '',
      '```{math}',
      ':label: café-math',
      'x',
      '```',
    ];
    expect(collectLabels(source)).toEqual(['intro', 'sec:a.b/c-1_2+@*|<>', 'café-math']);
  });

  test('reads the label of a directive in a blockquote, or on the line of a list item', () => {
    const source = [
      '> ```{math}',
      '> :label: quoted-math',
      '>',
      '> x',
      '> ```',
      '',
      '1. ```{figure} a.png',
      '   :name: listed-figure',
      '   ```',
    ];
    expect(collectLabels(source)).toEqual(['quoted-math', 'listed-figure']);
  });
});

describe('planGlueLabels', () => {
  test('names the page in a label that a page before it, in sorted order, makes', () => {
    const glued = (...keys: string[]) =>
      keys.flatMap((key) => [`\`\`\`{glue:figure} ${key}`, '```', '']);
    expect(
      planGlueLabels([
        { path: 'page.md', lines: glued('a', 'B') },
        { path: 'zebra.md', lines: glued('b') },
        { path: 'another.md', lines: glued('a') },
        { path: 'other.md', lines: ['No glued figure.'] },
      ]),
    ).toEqual({
      'another.md': { a: 'glue-a' },
      'page.md': { a: 'glue-page-a', B: 'glue-B' },
      'zebra.md': { b: 'glue-zebra-b' },
    });
  });
});
