import { describe, expect, test } from 'vitest';
import { VFile } from 'vfile';
import { mystParse } from '../src';

describe('Parses colonFences', () => {
  test('colon fences parse', () => {
    const mdast = mystParse(
      `:::{tip .dropdown #my-label}\n:class: simple\nThis is a tip in a fence!\n:::`,
    );
    expect(mdast.children[0].type).toBe('mystDirective');
    expect((mdast.children[0] as any).name).toBe('tip');
    expect((mdast as any).children[0].options).toEqual({
      class: 'dropdown simple',
      label: 'my-label',
    });
    expect((mdast as any).children[0].children[0].class).toBe('dropdown simple');
    expect((mdast as any).children[0].children[0].label).toBe('my-label');
    expect((mdast as any).children[0].children[0].identifier).toBe('my-label');
  });
});

describe('Unexpected directive options', () => {
  test('warning carries a key of the form directive.option', () => {
    const vfile = new VFile();
    mystParse('```{code-cell} python\n:cell_style: split\n\n1 + 1\n```', { vfile });
    const message = vfile.messages.find((m) => m.message.includes('unexpected option'));
    expect(message?.ruleId).toBe('directive-options-correct');
    expect((message as any)?.key).toBe('code-cell.cell_style');
  });
});

describe('code-cell load', () => {
  test('is an option, kept on the code node for myst-cli to read', () => {
    const vfile = new VFile();
    const mdast = mystParse('A paragraph.\n\n```{code-cell} python\n:load: helpers/model.py\n```', {
      vfile,
    });
    expect(vfile.messages).toEqual([]);
    const code = (mdast as any).children[1].children[0].children[0];
    expect(code.type).toBe('code');
    expect(code.load).toBe('helpers/model.py');
    expect(code.value).toBe('');
    // For an error in myst-cli to name the cell's line
    expect(code.position?.start.line).toBe(3);
  });
  test('is an error when it names no file', () => {
    for (const src of [
      '```{code-cell} python\n:load:\n```',
      '```{code-cell} python\n---\nload: ""\n---\n```',
    ]) {
      const vfile = new VFile();
      const mdast = mystParse(src, { vfile });
      expect(vfile.messages.map((m) => [m.ruleId, m.fatal])).toEqual([['code-cell-loads', true]]);
      expect((mdast as any).children[0].children[0].children[0].load).toBeUndefined();
    }
  });
  test('warns when the cell also has a body', () => {
    const vfile = new VFile();
    mystParse('```{code-cell} python\n:load: helpers/model.py\n\nx = 1\n```', { vfile });
    expect(vfile.messages.map((m) => m.ruleId)).toEqual(['code-cell-loads']);
  });
});

describe('code-cell alt and width', () => {
  test('are options of the cell, kept in its data', () => {
    const vfile = new VFile();
    const mdast = mystParse(
      '```{code-cell} python\n:alt: Two sine waves\n:width: 80%\n\nplot()\n```',
      { vfile },
    );
    expect(vfile.messages.filter((m) => m.message.includes('unexpected option'))).toEqual([]);
    const block = (mdast as any).children[0].children[0];
    expect(block.type).toBe('block');
    expect(block.data).toEqual({ alt: 'Two sine waves', width: '80%' });
  });
});
