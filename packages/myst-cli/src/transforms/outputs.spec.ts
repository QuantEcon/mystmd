import { describe, expect, it } from 'vitest';
import { VFile } from 'vfile';
import { selectAll } from 'unist-util-select';
import type { GenericParent } from 'myst-common';
import { reduceOutputs, stringIsMatplotlibOutput, transformFilterOutputStreams } from './outputs';
import { Session } from '../session/session';
import { castSession } from '../session/cache';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('reduceOutputs', () => {
  it('output with no data is removed', async () => {
    const mdast = {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
            {
              type: 'outputs',
              children: [
                {
                  type: 'output',
                  id: 'abc123',
                  jupyter_data: null,
                  children: [],
                },
              ],
            },
          ],
        },
      ],
    };
    reduceOutputs(new Session(), mdast, 'notebook.ipynb', '/my/folder');
    expect(mdast).toEqual({
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
          ],
        },
      ],
    });
  });
  it('output with complex data is removed', async () => {
    const mdast = {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
            {
              type: 'outputs',
              id: 'abc123',
              children: [
                {
                  type: 'output',
                  children: [],
                  jupyter_data: {
                    output_type: 'display_data',
                    execution_count: 3,
                    metadata: {},
                    data: {
                      'application/octet-stream': {
                        content_type: 'application/octet-stream',
                        hash: 'def456',
                        path: '/my/path/def456.png',
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(mdast.children[0].children.length).toEqual(2);
    reduceOutputs(new Session(), mdast, 'notebook.ipynb', '/my/folder');
    expect(mdast).toEqual({
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
          ],
        },
      ],
    });
  });
  it('outputs is replaced with placeholder image', async () => {
    const mdast = {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
            {
              type: 'outputs',
              id: 'abc123',
              children: [
                {
                  type: 'image',
                  placeholder: true,
                  url: 'placeholder.png',
                },
              ],
            },
          ],
        },
      ],
    };
    expect(mdast.children[0].children.length).toEqual(2);
    reduceOutputs(new Session(), mdast, 'notebook.ipynb', '/my/folder');
    expect(mdast).toEqual({
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'text',
                  value: 'hi',
                },
              ],
            },
            {
              type: 'image',
              placeholder: true,
              url: 'placeholder.png',
            },
          ],
        },
      ],
    });
  });
  it('an image output takes the alt and width of its outputs node', async () => {
    const session = new Session();
    castSession(session).$outputs['abc123hash'] = [
      'iVBORw0KGgo=',
      { contentType: 'image/png', encoding: 'base64' },
    ] as any;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'reduce-outputs-'));
    const output = (alt?: string, width?: string): any => ({
      type: 'outputs',
      id: 'o1',
      ...(alt ? { alt } : {}),
      ...(width ? { width } : {}),
      children: [
        {
          type: 'output',
          jupyter_data: {
            output_type: 'display_data',
            metadata: {},
            data: { 'image/png': { content_type: 'image/png', hash: 'abc123hash' } },
          },
        },
      ],
    });
    const mdast: any = {
      type: 'root',
      children: [
        { type: 'block', children: [output('Two sine waves', '80%')] },
        { type: 'block', children: [output()] },
      ],
    };
    reduceOutputs(session, mdast, path.join(folder, 'page.md'), folder);
    const images = selectAll('image', mdast) as any[];
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ alt: 'Two sine waves', width: '80%' });
    expect(images[1].alt).toBeUndefined();
    expect(images[1].width).toBeUndefined();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  // // These tests now require file IO...
  // it('image output converts to image node', async () => {
  //   const mdast = {
  //     type: 'root',
  //     children: [
  //       {
  //         type: 'output',
  //         id: 'abc123',
  //         data: [
  //           {
  //             output_type: 'display_data',
  //             execution_count: 3,
  //             metadata: {},
  //             data: {
  //               'image/png': {
  //                 content_type: 'image/png',
  //                 hash: 'def456',
  //                 path: '/my/path/def456.png',
  //               },
  //               'text/plain': {
  //                 content_type: 'text/plain',
  //                 hash: 'a6255a8d7ac11cabe5829e143599f112',
  //                 path: '/my/path/a6255a8d7ac11cabe5829e143599f112.txt',
  //               },
  //             },
  //           },
  //         ],
  //       },
  //     ],
  //   };
  //   reduceOutputs(new Session(), mdast, 'notebook.ipynb', '/my/folder');
  //   expect(mdast.children.length).toEqual(1);
  //   expect(mdast.children[0].type).toEqual('image');
  // });
  // it('multiple outputs are maintained', async () => {
  //   const mdast = {
  //     type: 'root',
  //     children: [
  //       {
  //         type: 'output',
  //         id: 'abc123',
  //         data: [
  //           {
  //             output_type: 'display_data',
  //             execution_count: 3,
  //             metadata: {},
  //             data: {
  //               'image/png': {
  //                 content_type: 'image/png',
  //                 hash: 'def456',
  //                 path: '/my/path/def456.png',
  //               },
  //               'text/plain': {
  //                 content_type: 'text/plain',
  //                 hash: 'a6255a8d7ac11cabe5829e143599f112',
  //                 path: '/my/path/a6255a8d7ac11cabe5829e143599f112.txt',
  //               },
  //             },
  //           },
  //           {
  //             output_type: 'display_data',
  //             execution_count: 3,
  //             metadata: {},
  //             data: {
  //               'image/png': {
  //                 content_type: 'image/png',
  //                 hash: 'ghi789',
  //                 path: '/my/path/ghi789.png',
  //               },
  //               'text/plain': {
  //                 content_type: 'text/plain',
  //                 hash: 'a6255a8d7ac11cabe5829e143599f112',
  //                 path: '/my/path/a6255a8d7ac11cabe5829e143599f112.txt',
  //               },
  //             },
  //           },
  //         ],
  //       },
  //       {
  //         type: 'output',
  //         id: 'jkl012',
  //         data: [
  //           {
  //             output_type: 'display_data',
  //             execution_count: 3,
  //             metadata: {},
  //             data: {
  //               'image/png': {
  //                 content_type: 'image/png',
  //                 hash: 'mno345',
  //                 path: '/my/path/mno345.png',
  //               },
  //               'text/plain': {
  //                 content_type: 'text/plain',
  //                 hash: 'a6255a8d7ac11cabe5829e143599f112',
  //                 path: '/my/path/a6255a8d7ac11cabe5829e143599f112.txt',
  //               },
  //             },
  //           },
  //         ],
  //       },
  //     ],
  //   };
  //   reduceOutputs(new Session(), mdast, 'notebook.ipynb', '/my/folder');
  //   expect(mdast.children.length).toEqual(3);
  //   expect(mdast.children[0].type).toEqual('image');
  //   expect(mdast.children[1].type).toEqual('image');
  //   expect(mdast.children[2].type).toEqual('image');
  // });
  it.each([
    ['<Figure size 720x576 with 1 Axes>', true],
    ['<matplotlib.legend.Legend at 0x7fb7fc701b90>', true],
    ["Text(0.5, 0.98, 'Test 1')", true],
    [
      '(<Figure size 1224x576 with 1 Axes>,\n<matplotlib.axes._subplots.AxesSubplot at 0x7fd733d23e90>)',
      true,
    ],
    ['Not matplotlib', false],
  ])('%s', (string, bool) => {
    expect(stringIsMatplotlibOutput(string)).toBe(bool);
  });
});

describe('transformFilterOutputStreams', () => {
  const LINE = '[<matplotlib.lines.Line2D at 0x7f8b2c3d4e50>]';
  function cellWithResult(text: unknown, visibility?: string): GenericParent {
    return {
      type: 'root',
      children: [
        {
          type: 'block',
          children: [
            {
              type: 'outputs',
              visibility,
              children: [
                {
                  type: 'output',
                  jupyter_data: {
                    output_type: 'execute_result',
                    execution_count: 1,
                    metadata: {},
                    data: { 'text/plain': text },
                  },
                },
              ],
            },
          ],
        },
      ],
    };
  }
  it('removes a matplotlib string from a shown output, with a warning', () => {
    const vfile = new VFile();
    const mdast = cellWithResult({ content_type: 'text/plain', content: LINE });
    transformFilterOutputStreams(mdast, vfile);
    expect(selectAll('output', mdast)).toEqual([]);
    expect(vfile.messages.map(({ message }) => message)).toEqual([
      'Removing matplotlib string from outputs',
    ]);
  });
  // A removed output has not been minified, so it may hold a string or a list of lines
  it.each([
    ['a string', LINE],
    ['a list of lines', [LINE]],
  ])('removes a matplotlib string held as %s from a removed output, with no warning', (_, text) => {
    const vfile = new VFile();
    const mdast = cellWithResult(text, 'remove');
    transformFilterOutputStreams(mdast, vfile);
    expect(selectAll('output', mdast)).toEqual([]);
    expect(vfile.messages).toEqual([]);
  });
  it.each([
    ['warn', 'Output contains matplotlib string'],
    ['error', 'Output contains matplotlib string'],
  ] as const)(
    'keeps a matplotlib string in a removed output under %s, and still reports it',
    (setting, message) => {
      const vfile = new VFile();
      const mdast = cellWithResult(LINE, 'remove');
      transformFilterOutputStreams(mdast, vfile, { output_matplotlib_strings: setting });
      expect(selectAll('output', mdast)).toHaveLength(1);
      expect(vfile.messages.map((m) => [m.message, m.fatal])).toEqual([
        [message, setting === 'error' ? true : false],
      ]);
    },
  );
  it('keeps other text', () => {
    const mdast = cellWithResult('Not matplotlib');
    transformFilterOutputStreams(mdast, new VFile());
    expect(selectAll('output', mdast).length).toBe(1);
  });
});
