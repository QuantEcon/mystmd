import { describe, expect, test } from 'vitest';
import { RuleId } from 'myst-common';
import { mystParse } from '../../src';
import { select } from 'unist-util-select';
import { VFile } from 'vfile';

describe('basic directive tests', () => {
  test('Errors not raised for directives that are not processed', () => {
    const vfile1 = new VFile();
    mystParse('````{code}\n```{dontraiseerror}\n```\n````', { vfile: vfile1 }) as any;
    expect(vfile1.messages).toEqual([]);
    const vfile2 = new VFile();
    mystParse('```{raiseerror}\nblah\n```', { vfile: vfile2 }) as any;
    expect(vfile2.messages).toMatchObject([
      {
        message: 'unknown directive: raiseerror',
        ruleId: RuleId.directiveKnown,
      },
    ]);
  });
  test.each([
    ['option', '```{code} python\n:caption: A {sub}`b`\nc\n```'],
    ['argument', ':::{csv-table} A {sub}`b`\nc,d\n:::'],
  ])('Roles are run in a parsed %s, when the body is a string', (_, markdown) => {
    const vfile = new VFile();
    const tree = mystParse(markdown, { vfile });
    expect(vfile.messages).toEqual([]);
    const role = select('caption mystRole', tree) as any;
    expect(role.processed).toBeUndefined();
    expect(role.children).toMatchObject([{ type: 'subscript' }]);
  });
  test('Roles are run in the caption of a code-cell, which is kept in the block data', () => {
    const vfile = new VFile();
    const tree = mystParse('```{code-cell} python\n:caption: A {sub}`b`\nc\n```', { vfile });
    expect(vfile.messages).toEqual([]);
    const block = select('block', tree) as any;
    const role = select('mystRole', {
      type: 'caption',
      children: block.data.caption,
    } as any) as any;
    expect(role.processed).toBeUndefined();
    expect(role.children).toMatchObject([{ type: 'subscript' }]);
  });
  test('Unknown roles raise errors in a parsed option, but not in a string option or body', () => {
    const vfile1 = new VFile();
    mystParse('```{code} python\n:filename: {dontraise}`a`\n{dontraise}`b`\n```', {
      vfile: vfile1,
    });
    expect(vfile1.messages).toEqual([]);
    const vfile2 = new VFile();
    mystParse('```{code} python\n:caption: {raiseerror}`a`\nb\n```', { vfile: vfile2 });
    expect(vfile2.messages).toMatchObject([
      { message: 'unknown role: raiseerror', ruleId: RuleId.roleKnown },
    ]);
  });
});
