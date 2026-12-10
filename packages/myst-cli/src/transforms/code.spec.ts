import { afterEach, describe, expect, it } from 'vitest';
import { VFile } from 'vfile';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session } from '../session';
import { selectFileDependencies } from '../store/selectors';
import {
  liftCodeMetadataToBlock,
  metadataFromCode,
  propagateBlockDataToCode,
  checkMetaTags,
  loadCodeCellSources,
} from './code';

describe('metadataFromCode', () => {
  it('empty code returns self', async () => {
    const value = '';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({ value });
  });
  it('normal code returns self', async () => {
    const value = 'a = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({ value });
  });
  it('starting newlines are persisted without metadata', async () => {
    const value = '\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({ value });
  });
  it('starting comments are persisted', async () => {
    const value = '\n# comment\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({ value });
  });
  it('basic metadata is parsed', async () => {
    const value = '#| key: value\n#| flag: true\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({
      value,
      metadata: { key: 'value', flag: true },
    });
  });
  it('basic metadata with SPACE between `#` and `|` is parsed', async () => {
    const value = '# | key: value\n# | flag: true\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({
      value,
      metadata: { key: 'value', flag: true },
    });
  });
  it('whitespace is ignored around metadata', async () => {
    const value = '\n\n#| key: value\n\n#| flag: true\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({
      value,
      metadata: { key: 'value', flag: true },
    });
  });
  it('whitespace is removed around metadata', async () => {
    const value = '\n\n#| key: value\n\n#| flag: true\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value, { remove: true })).toEqual({
      value: 'a = 5 + 5\nprint(a)',
      metadata: { key: 'value', flag: true },
    });
  });
  it('invalid metadata is passed and not removed', async () => {
    const value = '\n\n#| invalid\n\n#|   yaml...:\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value, { remove: true })).toEqual({
      value,
    });
  });
  it('allows for a cell-magic to come first', async () => {
    const value = '%%time\n#| key: value\n\n#| flag: true\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({
      value,
      metadata: { key: 'value', flag: true },
    });
  });
  it('allows for a cell-magic to come first, but not in the middle', async () => {
    const value = '\n\n%%time\n#| key: value\n%%time\n#| flag: true\n\n\na = 5 + 5\nprint(a)';
    expect(metadataFromCode(new Session(), new VFile(''), value)).toEqual({
      value,
      metadata: { key: 'value' },
    });
  });
});

describe('liftCodeMetadataToBlock', () => {
  it('no code metadata', async () => {
    const mdast: any = {
      type: 'root',
      children: [
        {
          type: 'block',
          data: { key: 'value' },
          children: [
            {
              type: 'code',
              value: 'print("hello world")',
            },
          ],
        },
      ],
    };
    liftCodeMetadataToBlock(new Session(), new VFile(''), mdast);
    expect(mdast.children[0].data).toEqual({ key: 'value' });
    expect(mdast.children[0].children[0].value).toEqual('print("hello world")');
  });
  it('metadata moved to block data', async () => {
    const mdast: any = {
      type: 'root',
      children: [
        {
          type: 'block',
          data: { key: 'value' },
          children: [
            {
              type: 'code',
              value: '#| label: codeBlock\nprint("hello world")',
            },
          ],
        },
      ],
    };
    liftCodeMetadataToBlock(new Session(), new VFile(''), mdast);
    expect(mdast.children[0].data).toEqual({ key: 'value', label: 'codeBlock' });
    expect(mdast.children[0].children[0].value).toEqual('print("hello world")');
  });
  it('multiple metadata, first moved to block, other ignored', async () => {
    const mdast: any = {
      type: 'root',
      children: [
        {
          type: 'block',
          data: { key: 'value' },
          children: [
            {
              type: 'code',
              value: '#| label: codeBlock\nprint("hello world")',
            },
            {
              type: 'code',
              value: '#| label: another\nprint("hello world2")',
            },
          ],
        },
      ],
    };
    liftCodeMetadataToBlock(new Session(), new VFile(''), mdast);
    expect(mdast.children[0].data).toEqual({ key: 'value', label: 'codeBlock' });
    expect(mdast.children[0].children[0].value).toEqual('print("hello world")');
    expect(mdast.children[0].children[1].value).toEqual('print("hello world2")');
  });
});

function build_mdast(tags: string[], has_output: boolean) {
  const mdast: any = {
    type: 'root',
    children: [
      {
        type: 'block',
        children: [
          {
            type: 'code',
            executable: true,
          },
        ],
        data: {
          tags: tags,
        },
      },
    ],
  };
  if (has_output) {
    mdast.children[0].children.push({
      type: 'outputs',
      children: [{ type: 'output', children: [] }],
    });
  }
  return mdast;
}

describe('checkMetaTags', () => {
  it('filter tags', async () => {
    const tags = ['hide-cell', 'remove-input', 'tag-1', 'tag-2'];
    for (const filter of [true, false]) {
      const mdast = build_mdast(tags, true);
      const vfile = new VFile();
      checkMetaTags(vfile, {} as any, tags, filter);
      const result = mdast.children[0].data.tags;
      if (filter) {
        expect(result).toEqual(['tag-1', 'tag-2']);
      } else {
        expect(result).toEqual(tags);
      }
    }
  });
  it('validate tags with duplicate', async () => {
    for (const action of ['hide', 'remove']) {
      const tags: string[] = [];
      for (const target of ['cell', 'input', 'output']) {
        const tag = `${action}-${target}`;
        tags.push(tag);
        tags.push(tag);
      }
      const validMetatags = checkMetaTags(new VFile(), {} as any, tags, true);
      const expected: string[] = [];
      for (const target of ['cell', 'input', 'output']) {
        expected.push(`${action}-${target}`);
      }
      expect(validMetatags).toEqual(expected);
    }
  });
  it('validate tags with conflict', async () => {
    const tags: string[] = [];
    for (const action of ['hide', 'remove']) {
      for (const target of ['cell', 'input', 'output']) {
        tags.push(`${action}-${target}`);
      }
    }
    const validMetatags = checkMetaTags(new VFile(), {} as any, tags, true);
    const expected: string[] = [];
    for (const target of ['cell', 'input', 'output']) {
      expected.push(`remove-${target}`);
    }
    expect(validMetatags).toEqual(expected);
  });
  it('validate tags with duplicate, conflict and filter', async () => {
    for (const filter of [true, false]) {
      const tags = ['tag-1', 'tag-2'];
      for (const action of ['hide', 'remove']) {
        for (const target of ['cell', 'input', 'output']) {
          tags.push(`${action}-${target}`);
          tags.push(`${action}-${target}`);
        }
      }
      const validMetatags = checkMetaTags(new VFile(), {} as any, tags, filter);
      const expected: string[] = [];
      for (const target of ['cell', 'input', 'output']) {
        expected.push(`remove-${target}`);
      }
      expect(validMetatags).toEqual(expected);
    }
  });
  it('duplicate tag warn', async () => {
    for (const action of ['hide', 'remove']) {
      for (const target of ['cell', 'input', 'output']) {
        const tag = `${action}-${target}`;
        const mdast = build_mdast([tag, tag], true);
        const vfile = new VFile();
        propagateBlockDataToCode(new Session(), vfile, mdast);
        expect(vfile.messages[0].message).toBe(`tag '${tag}' is duplicated`);
      }
    }
  });
  it('tag conflict warn', async () => {
    for (const target of ['cell', 'input', 'output']) {
      const tags = [`hide-${target}`, `remove-${target}`];
      const mdast = build_mdast(tags, true);
      const vfile = new VFile();
      propagateBlockDataToCode(new Session(), vfile, mdast);
      const message = `'hide-${target}' and 'remove-${target}' both exist`;
      expect(vfile.messages[0].message).toBe(message);
    }
  });
});

describe('propagateBlockDataToCode', () => {
  it('single tag propagation', async () => {
    for (const action of ['hide', 'remove']) {
      for (const target of ['cell', 'input', 'output']) {
        for (const has_output of [true, false]) {
          const tag = `${action}-${target}`;
          const mdast = build_mdast([tag], has_output);
          propagateBlockDataToCode(new Session(), new VFile(), mdast);
          let result = '';
          const outputsNode = mdast.children[0].children[1];
          switch (target) {
            case 'cell':
              result = mdast.children[0].visibility;
              break;
            case 'input':
              result = mdast.children[0].children[0].visibility;
              break;
            case 'output':
              if (!has_output) {
                expect(outputsNode).toEqual(undefined);
                continue;
              }
              result = outputsNode.visibility;
              break;
            default:
              throw new Error();
          }
          expect(result).toEqual(action);
        }
      }
    }
  });
  it('multi tags propagation', async () => {
    for (const action of [`hide`, `remove`]) {
      for (const has_output of [true, false]) {
        const tags = [`${action}-cell`, `${action}-input`, `${action}-output`];
        const mdast = build_mdast(tags, has_output);
        propagateBlockDataToCode(new Session(), new VFile(), mdast);
        const blockNode = mdast.children[0];
        const codeNode = mdast.children[0].children[0];
        const outputsNode = mdast.children[0].children[1];
        expect(blockNode.visibility).toEqual(action);
        expect(codeNode.visibility).toEqual(action);
        if (has_output) {
          expect(outputsNode.visibility).toEqual(action);
        } else {
          expect(outputsNode).toEqual(undefined);
        }
      }
    }
  });
  it('placeholder creates image node child of outputs', async () => {
    const mdast: any = {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'code',
              executable: true,
            },
            {
              type: 'outputs',
              children: [],
            },
          ],
          data: {
            placeholder: 'placeholder.png',
          },
        },
      ],
    };
    propagateBlockDataToCode(new Session(), new VFile(), mdast);
    const outputsNode = mdast.children[0].children[1];
    expect(outputsNode.children?.length).toEqual(1);
    expect(outputsNode.children[0].type).toEqual('image');
    expect(outputsNode.children[0].placeholder).toBeTruthy();
  });
  it('placeholder passes with no outputs', async () => {
    const mdast: any = {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'code',
              executable: true,
            },
          ],
          data: {
            placeholder: 'placeholder.png',
          },
        },
      ],
    };
    propagateBlockDataToCode(new Session(), new VFile(), mdast);
    expect(mdast.children.length).toEqual(1);
    expect(mdast.children[0].children.length).toEqual(1);
  });
});

describe('loadCodeCellSources', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });
  function setup() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-load-'));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'lectures', '_static'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'lectures', '_static', 'model.py'),
      'def f(x):\n    return x\n\n',
    );
    fs.writeFileSync(
      path.join(root, 'lectures', '_static', 'crlf.py'),
      '\uFEFFa = 1\r\nb = 2\rc = 3\r\n',
    );
    fs.writeFileSync(path.join(root, 'shared.py'), 'SHARED = 1\n');
    const session = new Session();
    (session as any).sourcePath = () => root;
    return { root, session, page: path.join(root, 'lectures', 'page.md') };
  }
  const tree = (...codes: any[]): any => ({
    type: 'root',
    children: codes.map((code) => ({ type: 'block', children: [{ type: 'code', ...code }] })),
  });
  const codeOf = (mdast: any, i: number) => mdast.children[i].children[0];

  it('replaces the source with the file, relative to the page or to the project root', () => {
    const { session, page } = setup();
    const mdast = tree(
      { value: '', load: '_static/model.py' },
      { value: '', load: '/shared.py' },
      { value: 'untouched = 1' },
    );
    const vfile = new VFile();
    loadCodeCellSources(session, page, mdast, vfile);
    expect(codeOf(mdast, 0).value).toBe('def f(x):\n    return x');
    expect(codeOf(mdast, 1).value).toBe('SHARED = 1');
    expect(codeOf(mdast, 2).value).toBe('untouched = 1');
    expect(codeOf(mdast, 0).load).toBeUndefined();
    expect(vfile.messages).toEqual([]);
  });
  it('replaces a body too', () => {
    const { session, page } = setup();
    const mdast = tree({ value: 'x = 1', load: '_static/model.py' });
    loadCodeCellSources(session, page, mdast, new VFile());
    expect(codeOf(mdast, 0).value).toBe('def f(x):\n    return x');
  });
  it('makes line endings \\n and drops a byte-order mark', () => {
    const { session, page } = setup();
    const mdast = tree({ value: '', load: '_static/crlf.py' });
    loadCodeCellSources(session, page, mdast, new VFile());
    expect(codeOf(mdast, 0).value).toBe('a = 1\nb = 2\nc = 3');
  });
  it('records the file as a dependency of the page', () => {
    const { root, session, page } = setup();
    loadCodeCellSources(session, page, tree({ value: '', load: '_static/model.py' }), new VFile());
    expect(selectFileDependencies(session.store.getState(), page)).toEqual([
      path.join(root, 'lectures', '_static', 'model.py'),
    ]);
  });
  it('is an error naming the file when it is missing or a folder, and the cell keeps its source; // is the project root', () => {
    const { session, page } = setup();
    const mdast = tree(
      {
        value: '',
        load: '_static/missing.py',
        position: { start: { line: 7, column: 1 }, end: { line: 9, column: 4 } },
      },
      { value: 'y = 2', load: '_static' },
      // A doubled slash still means the project root, not the file system's
      { value: '', load: '//shared.py' },
    );
    const vfile = new VFile();
    loadCodeCellSources(session, page, mdast, vfile);
    expect(codeOf(mdast, 0).value).toBe('');
    expect(codeOf(mdast, 1).value).toBe('y = 2');
    expect(codeOf(mdast, 2).value).toBe('SHARED = 1');
    expect(vfile.messages.map((m) => m.ruleId)).toEqual(['code-cell-loads', 'code-cell-loads']);
    expect(vfile.messages[0].message).toContain('_static/missing.py');
    // The error points at the code node's position, which the directive sets
    expect(vfile.messages[0].line).toBe(7);
    expect(vfile.messages[0].fatal).toBe(true);
  });
});

describe('propagateBlockDataToCode: alt and width', () => {
  function cell(data: Record<string, any>, withOutputs = true): any {
    return {
      type: 'root',
      children: [
        {
          type: 'block',
          kind: 'notebook-code',
          data,
          children: [
            { type: 'code', executable: true, value: 'plot()' },
            ...(withOutputs ? [{ type: 'outputs', id: 'o1', children: [] }] : []),
          ],
        },
      ],
    };
  }
  const outputs = (mdast: any) => mdast.children[0].children[1];

  it('puts the cell alt and width on its outputs node', () => {
    const mdast = cell({ alt: 'Two sine waves', width: '80%' });
    propagateBlockDataToCode(new Session(), new VFile(''), mdast);
    expect(outputs(mdast).alt).toBe('Two sine waves');
    expect(outputs(mdast).width).toBe('80%');
  });
  it('reads a bare number as pixels', () => {
    for (const width of [500, '500', ' 500 ']) {
      const mdast = cell({ width });
      propagateBlockDataToCode(new Session(), new VFile(''), mdast);
      expect(outputs(mdast).width).toBe('500px');
    }
  });
  it('finds the outputs inside a figure container', () => {
    const mdast = cell({ width: '300px' });
    const block = mdast.children[0];
    block.children = [{ type: 'container', kind: 'figure', children: block.children }];
    propagateBlockDataToCode(new Session(), new VFile(''), mdast);
    expect(block.children[0].children[1].width).toBe('300px');
  });
  it('gives a placeholder image the same width', () => {
    const mdast = cell({ placeholder: 'static.png', width: 500, alt: 'A plot' });
    propagateBlockDataToCode(new Session(), new VFile(''), mdast);
    const placeholder = outputs(mdast).children[0];
    expect(placeholder).toMatchObject({ type: 'image', placeholder: true, width: '500px' });
    expect(outputs(mdast).width).toBe('500px');
  });
  it('ignores an empty alt, an empty or invalid width, and a cell without outputs', () => {
    const mdast = cell({ alt: ' ', width: '' });
    propagateBlockDataToCode(new Session(), new VFile(''), mdast);
    expect(outputs(mdast).alt).toBeUndefined();
    expect(outputs(mdast).width).toBeUndefined();
    for (const width of [0, -10, Number.NaN, '0', ' 0.0 ', ['500px']]) {
      const other = cell({ width });
      propagateBlockDataToCode(new Session(), new VFile(''), other);
      expect(outputs(other).width).toBeUndefined();
    }
    const noOutputs = cell({ alt: 'A plot', width: '50%' }, false);
    propagateBlockDataToCode(new Session(), new VFile(''), noOutputs);
    expect(noOutputs.children[0].children).toHaveLength(1);
  });
});
