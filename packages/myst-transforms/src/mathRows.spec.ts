import { describe, expect, test } from 'vitest';
import { u } from 'unist-builder';
import { VFile } from 'vfile';
import { scanMathRows, buildRowTex, tagReferenceText } from './mathRows';
import { mathLabelTransform, mathTransform, renderRowNumberedMathTransform } from './math';
import { ReferenceState, enumerateTargetsTransform } from './enumerate';

describe('scanMathRows', () => {
  test('splits a two-row align', () => {
    const scan = scanMathRows('\\begin{align}a &= b \\\\ c &= d\\end{align}');
    expect(scan).toBeDefined();
    expect(scan?.env).toBe('align');
    expect(scan?.starred).toBeUndefined();
    expect(scan?.rows.map((r) => r.tex.trim())).toEqual(['a &= b', 'c &= d']);
    expect(scan?.rows[0].sep).toBe('\\\\');
  });
  test('starred align is marked starred', () => {
    const scan = scanMathRows('\\begin{align*}a &= b \\\\ c &= d\\end{align*}');
    expect(scan?.starred).toBe(true);
  });
  test('does not split on \\\\ inside nested cases', () => {
    const scan = scanMathRows(
      '\\begin{align}f(x) &= \\begin{cases} 1 \\\\ 0 \\end{cases} \\\\ g &= h\\end{align}',
    );
    expect(scan?.rows).toHaveLength(2);
    expect(scan?.rows[0].tex).toContain('cases');
  });
  test('does not split on \\\\ inside a brace group', () => {
    const scan = scanMathRows('\\begin{align}a &= \\text{x \\\\ y} \\\\ c &= d\\end{align}');
    expect(scan?.rows).toHaveLength(2);
  });
  test('handles \\\\* and \\\\[len] separators', () => {
    const scan = scanMathRows('\\begin{align}a &= b \\\\* c &= d \\\\[2em] e &= f\\end{align}');
    expect(scan?.rows).toHaveLength(3);
    expect(scan?.rows[0].sep).toBe('\\\\*');
    expect(scan?.rows[1].sep).toBe('\\\\[2em]');
  });
  test('extracts per-row labels, nonumber, and tags', () => {
    const scan = scanMathRows(
      '\\begin{align}x &= y \\label{eq-xy} \\\\ u &= v \\nonumber \\\\ w &= z \\tag{A1}\\end{align}',
    );
    expect(scan?.labelsStripped).toBe(true);
    expect(scan?.rows[0].labels).toEqual(['eq-xy']);
    expect(scan?.rows[0].tex).not.toContain('\\label');
    expect(scan?.rows[1].nonumber).toBe(true);
    expect(scan?.rows[2].tag).toBe('A1');
  });
  test('reads a tag with nested brace groups in full', () => {
    const scan = scanMathRows(
      '\\begin{align}a &= b \\tag{\\text{A}} \\\\ c &= d \\tag*{(\\text{B}.1)}\\end{align}',
    );
    expect(scan?.rows[0].tag).toBe('\\text{A}');
    expect(scan?.rows[0].tagStar).toBeUndefined();
    expect(scan?.rows[1].tag).toBe('(\\text{B}.1)');
    expect(scan?.rows[1].tagStar).toBe(true);
  });
  test('captures the alignat argument', () => {
    const scan = scanMathRows('\\begin{alignat}{2}a &= b \\\\ c &= d\\end{alignat}');
    expect(scan?.env).toBe('alignat');
    expect(scan?.envArg).toBe('{2}');
    expect(scan?.rows).toHaveLength(2);
  });
  test('drops a whitespace-only trailing row', () => {
    const scan = scanMathRows('\\begin{align}a &= b \\\\ c &= d \\\\\n\\end{align}');
    expect(scan?.rows).toHaveLength(2);
    expect(scan?.rows[1].sep).toBeUndefined();
  });
  test('returns undefined for non-row environments', () => {
    expect(scanMathRows('\\begin{equation}a = b\\end{equation}')).toBeUndefined();
    expect(scanMathRows('\\begin{aligned}a &= b \\\\ c &= d\\end{aligned}')).toBeUndefined();
    expect(scanMathRows('a = b')).toBeUndefined();
  });
  test('returns undefined for unbalanced bodies', () => {
    expect(scanMathRows('\\begin{align}a &= { b \\\\ c\\end{align}')).toBeUndefined();
  });
});

describe('buildRowTex', () => {
  const info = {
    env: 'align' as const,
    rows: [
      { tex: 'a &= b', sep: '\\\\', enumerator: '1.1' },
      { tex: 'c &= d \\nonumber', sep: '\\\\', nonumber: true },
      { tex: 'e &= f', enumerator: '1.2', label: 'eq-f' },
    ],
  };
  test('injects tags for enumerated rows in the starred env', () => {
    const tex = buildRowTex(info, { starred: true, injectTags: true });
    expect(tex).toContain('\\begin{align*}');
    expect(tex).toContain('a &= b \\tag{1.1}');
    expect(tex).toContain('c &= d \\nonumber');
    expect(tex).not.toContain('\\nonumber \\tag');
    expect(tex).toContain('e &= f \\tag{1.2}');
  });
  test('re-injects labels for LaTeX export shape', () => {
    const tex = buildRowTex(info, { injectLabels: true });
    expect(tex).toContain('\\begin{align}');
    expect(tex).toContain('e &= f \\label{eq-f}');
    expect(tex).not.toContain('\\tag{1.1}');
  });
});

describe('rows with TeX comments (#231)', () => {
  const rows = (body: string) => {
    const scan = scanMathRows(`\\begin{align}\n${body}\n\\end{align}`)!;
    scan.rows.forEach((row, index) => (row.enumerator = `${index + 1}`));
    return scan;
  };
  const built = (body: string) =>
    buildRowTex(rows(body), { starred: true, injectTags: true })
      .replace('\\begin{align*}\n', '')
      .replace('\n\\end{align*}', '');

  test.each([
    ['a comment ending a row', 'a % x\n\\\\ b', 'a % x\n\\tag{1} \\\\\nb \\tag{2}'],
    ['a comment after \\\\', 'a \\\\ % x\nb % y', 'a \\tag{1} \\\\\n% x\nb % y\n\\tag{2}'],
    ['a commented-out row', 'a \\\\\n% b \\\\\nc', 'a \\tag{1} \\\\\n% b \\\\\nc \\tag{2}'],
    ['a commented-out last row', 'a \\\\\nb \\\\\n% c', 'a \\tag{1} \\\\\nb \n% c\n\\tag{2}'],
    ['an escaped \\%', 'a \\% \\\\ b', 'a \\% \\tag{1} \\\\\nb \\tag{2}'],
    ['a % after a line break', 'a \\\\% x\nb', 'a \\tag{1} \\\\\n% x\nb \\tag{2}'],
    ['a % in a URL', '\\href{a%20b}{c} \\\\ d', '\\href{a%20b}{c} \\tag{1} \\\\\nd \\tag{2}'],
    ['a % in \\verb', '\\verb|%| \\\\ d', '\\verb|%| \\tag{1} \\\\\nd \\tag{2}'],
    ['a brace in a comment', 'a % {\n\\\\ b', 'a % {\n\\tag{1} \\\\\nb \\tag{2}'],
  ])('%s', (_, body, expected) => {
    expect(built(body)).toBe(expected);
  });

  test('ignores a commented-out \\nonumber, \\tag and \\label', () => {
    const scan = rows('a % \\nonumber \\tag{A} \\label{eq-a}\n\\\\ b');
    expect(scan.rows.map((row) => [row.nonumber, row.tag, row.labels])).toEqual([
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
    ]);
    // The label is removed, so that it does not come to label the whole block
    expect(scan.labelsStripped).toBe(true);
    expect(buildRowTex(scan)).not.toContain('\\label');
  });

  test("writes a commented row's label and separator on a new line", () => {
    const scan = rows('a \\label{eq-a} % x\n\\\\ b');
    scan.rows[0].label = 'eq-a';
    expect(buildRowTex(scan, { injectLabels: true })).toContain('% x\n\\label{eq-a} \\\\\n');
  });
});

function pageWithMath(values: string[]) {
  return u(
    'root',
    values.map((value) => u('math', { value }) as any),
  ) as any;
}

const BOOK_NUMBERING = {
  frontmatter: {
    numbering: {
      book: { enabled: true },
      title: { enabled: true },
    },
  } as any,
};

describe('per-row numbering end to end', () => {
  test('align rows are numbered individually; nonumber skipped; labels resolve per row', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}',
      '\\begin{align}\nx &= y \\label{eq-xy} \\\\\nu &= v \\nonumber \\\\\nw &= z \\label{eq-wz}\n\\end{align}',
      '\\begin{equation}\nq = r\n\\end{equation}',
    ]);
    mathLabelTransform(tree, file);
    const [first, second, third] = tree.children as any[];
    expect(first.rows.rows).toHaveLength(2);
    expect(second.rows.rows).toHaveLength(3);
    expect(second.value).not.toContain('\\label');
    expect(third.rows).toBeUndefined();

    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    expect(first.rows.rows.map((r: any) => r.enumerator)).toEqual(['1', '2']);
    expect(first.enumerator).toBeUndefined();
    expect(second.rows.rows.map((r: any) => r.enumerator)).toEqual(['3', undefined, '4']);
    // The block after the aligns continues the counter where amsmath would
    expect(third.enumerator).toBe('5');
    // Row labels resolve to the row's number and anchor to the block
    expect(state.getTarget('eq-xy')?.node.enumerator).toBe('3');
    expect(state.getTarget('eq-wz')?.node.enumerator).toBe('4');
    expect(state.getTarget('eq-xy')?.node.html_id).toBe(second.html_id);
    expect(second.html_id).toBe('eq-xy');
  });

  test('tagged rows show the tag and do not advance the counter', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align}\na &= b \\tag{A} \\\\\nc &= d \\label{eq-cd}\n\\end{align}',
    ]);
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    const node = (tree.children as any[])[0];
    expect(node.rows.rows[0].enumerator).toBe('A');
    expect(node.rows.rows[1].enumerator).toBe('1');
    expect(state.getTarget('eq-cd')?.node.enumerator).toBe('1');
  });

  test('nested-brace tags survive scanning and enumeration intact', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align}\na &= b \\tag{\\text{A}} \\\\\nc &= d\n\\end{align}',
    ]);
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    const node = (tree.children as any[])[0];
    expect(node.rows.rows[0].tag).toBe('\\text{A}');
    // References show the tag as text (#84); the tag's TeX still draws the row
    expect(node.rows.rows[0].enumerator).toBe('A');
    expect(node.rows.rows[1].enumerator).toBe('1');
  });

  test('book-mode enumerators flow into the rows', () => {
    const file = new VFile();
    const tree = u('root', [
      u('heading', { depth: 1, enumerated: true }, [u('text', 'Chapter')]),
      u('math', { value: '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}' }),
    ]) as any;
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, ...BOOK_NUMBERING });
    enumerateTargetsTransform(tree, { state });
    const node = (tree.children as any[])[1];
    expect(node.rows.rows.map((r: any) => r.enumerator)).toEqual(['1.1', '1.2']);
  });

  test('starred align stays unnumbered and takes no block enumerator', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}',
      '\\begin{equation}\nq = r\n\\end{equation}',
    ]);
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    const [starred, eq] = tree.children as any[];
    expect(starred.enumerated).toBe(false);
    expect(starred.enumerator).toBeUndefined();
    expect(eq.enumerator).toBe('1');
  });

  test('rendered HTML carries per-row tags with the alignment axis preserved', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align}\nx &= y \\label{eq-xy} \\\\\nu &= v \\nonumber \\\\\nw &= z\n\\end{align}',
    ]);
    mathLabelTransform(tree, file);
    mathTransform(tree, file); // initial render, before enumeration
    const node = (tree.children as any[])[0];
    expect(node.html).toBeDefined();
    // No CSS-counter auto numbers in the visual HTML (the aria-hidden MathML
    // side may carry inert mml-eqn-num cells)
    const visualHtml = (html: string) => html.slice(html.indexOf('katex-html'));
    expect(visualHtml(node.html)).not.toContain('class="eqn-num"');
    const state = new ReferenceState('page.md', { vfile: file, ...BOOK_NUMBERING });
    enumerateTargetsTransform(tree, { state });
    expect(node.rows.rows.map((r: any) => r.enumerator)).toEqual(['1.1', undefined, '1.2']);
    renderRowNumberedMathTransform(tree, file);
    expect(node.html).toContain('1.1');
    expect(node.html).toContain('1.2'); // the \nonumber row was skipped, not the number
    expect(node.html).not.toContain('1.3');
    expect(visualHtml(node.html)).not.toContain('class="eqn-num"');
  });
});

describe('tagReferenceText (#84)', () => {
  test.each([
    ['A1', 'A1'],
    ['\\text{A}', 'A'],
    ['\\text{(capital Euler)}', 'capital Euler'],
    ['(budget)', 'budget'],
    ['(\\text{B}.1)', 'B.1'],
    ['\\mathrm{IAM}\\ \\text{loss}', 'IAM loss'],
    ['\\textrm{N--S}', 'N\u2013S'],
    ['a---b', 'a\u2014b'],
    ['(a) and (b)', '(a) and (b)'],
    ['\\mbox { x }', 'x'],
    ['\\textbf{B}', 'B'],
    ['R\\&D', 'R&D'],
    ['a\\!b', 'ab'],
    ['(x)\\ ', 'x'],
  ])('%s gives "%s"', (tag, text) => {
    expect(tagReferenceText(tag)).toBe(text);
  });
  test.each(['\\alpha', '\\text{$x$}', '\\text{}', '()', '\\frac{1}{2}'])(
    '%s is left as written',
    (tag) => {
      expect(tagReferenceText(tag)).toBe(tag);
    },
  );
});

describe('labelled starred environments and tag references (#83, #84)', () => {
  test('a labelled align* is unnumbered and does not advance the counter', () => {
    const file = new VFile();
    const tree = u('root', [
      u('math', { value: 'z_0 = 0', identifier: 'eq-base0', label: 'eq-base0' }),
      u('math', {
        value: '\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}',
        identifier: 'eq-star-outer',
        label: 'eq-star-outer',
      }),
      u('math', {
        value: '\\begin{align*}\ne &= f\n\\end{align*}',
        identifier: 'eq-star-one-row',
        label: 'eq-star-one-row',
      }),
      u('math', { value: 'z_1 = 1', identifier: 'eq-base1', label: 'eq-base1' }),
    ]) as any;
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    const [base0, starred, starredOneRow, base1] = tree.children as any[];
    expect(base0.enumerator).toBe('1');
    expect(starred.enumerated).toBe(false);
    expect(starred.enumerator).toBeUndefined();
    expect(starredOneRow.enumerated).toBe(false);
    expect(starredOneRow.enumerator).toBeUndefined();
    expect(base1.enumerator).toBe('2');
    // The labels are still targets
    expect(state.getTarget('eq-star-outer')).toBeDefined();
  });
  test('a labelled single-row starred environment with a tag is referred to by its tag', () => {
    const file = new VFile();
    const tree = u('root', [
      u('math', {
        value: '\\begin{align*}\ng &= h \\tag{X}\\label{eq-x}\n\\end{align*}',
      }),
      u('math', {
        value: '\\begin{gather*}\nk = l \\tag*{(G)}\n\\end{gather*}',
        identifier: 'eq-g',
        label: 'eq-g',
      }),
      u('math', { value: '\\begin{align*}\nm &= n \\tag{Y}\n\\end{align*}' }),
      u('math', { value: 'z = 1', identifier: 'eq-next', label: 'eq-next' }),
    ]) as any;
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    expect(state.getTarget('eq-x')?.node.enumerator).toBe('X');
    expect(state.getTarget('eq-g')?.node.enumerator).toBe('G');
    // Unlabelled, a tagged starred row needs no reference text
    expect((tree.children as any[])[2].enumerated).toBe(false);
    expect(state.getTarget('eq-next')?.node.enumerator).toBe('1');
  });
  test('an explicit enumerated: true still numbers a starred environment', () => {
    const file = new VFile();
    const tree = u('root', [
      u('math', {
        value: '\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}',
        identifier: 'eq-star',
        label: 'eq-star',
        enumerated: true,
      }),
    ]) as any;
    mathLabelTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    expect((tree.children as any[])[0].enumerator).toBe('1');
  });
  test('a reference to a tagged row reads as text, while the equation keeps its tag', () => {
    const file = new VFile();
    const tree = pageWithMath([
      '\\begin{align}\nl_1 &:= F_1(x) \\tag*{\\text{(capital Euler)}}\\label{eq-tagged}\\\\\nl_2 &:= F_2(x) \\label{eq-plain}\n\\end{align}',
      '\\begin{align}\nq &= r \\tag{\\text{(budget)}}\\label{eq-budget}\n\\end{align}',
    ]);
    mathLabelTransform(tree, file);
    mathTransform(tree, file);
    const state = new ReferenceState('page.md', { vfile: file, frontmatter: {} as any });
    enumerateTargetsTransform(tree, { state });
    renderRowNumberedMathTransform(tree, file);
    const [rows] = tree.children as any[];
    expect(state.getTarget('eq-tagged')?.node.enumerator).toBe('capital Euler');
    expect(state.getTarget('eq-plain')?.node.enumerator).toBe('1');
    expect(state.getTarget('eq-budget')?.node.enumerator).toBe('budget');
    expect(rows.rows.rows[0].tag).toBe('\\text{(capital Euler)}');
    expect(rows.html).toContain('capital Euler');
  });
});
