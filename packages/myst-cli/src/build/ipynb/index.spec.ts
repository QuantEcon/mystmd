import { beforeEach, describe, expect, it, vi } from 'vitest';
import memfs from 'memfs';
import { collectImageData, exportOption } from './index';
import type { LocalImageCopy } from './index';
import type { ISession } from '../../session/types.js';
import type { ExportWithOutput } from '../types.js';
import { addWarningForFile } from '../../utils/addWarningForFile.js';

vi.mock('fs', () => ({ ['default']: memfs.fs }));
vi.mock('../../utils/addWarningForFile.js', () => ({ addWarningForFile: vi.fn() }));

beforeEach(() => memfs.vol.reset());

const session = {
  sourcePath: () => '/project',
  log: { warn: vi.fn(), debug: vi.fn() },
} as unknown as ISession;

const image = (url: string) => ({ type: 'root', children: [{ type: 'image', url }] });
/** An output holding a file for each MIME type, as `{ 'image/png': 'files/a.png' }` */
const output = (paths: Record<string, string>) => ({
  type: 'output',
  children: [],
  jupyter_data: {
    output_type: 'display_data',
    metadata: {},
    data: Object.fromEntries(
      Object.entries(paths).map(([mime, path]) => [mime, { content_type: mime, path }]),
    ),
  },
});
const figureOf = (...outputs: any[]) => ({
  type: 'root',
  children: [
    {
      type: 'container',
      kind: 'figure',
      children: [{ type: 'outputs', children: outputs }],
    },
  ],
});
const base64 = (content: string) => Buffer.from(content).toString('base64');

describe('collectImageData', () => {
  it('reads an image next to the page, keyed by the url as written', async () => {
    memfs.vol.fromJSON({ '/project/fig/plot.png': 'PLOT' });
    const data = await collectImageData(
      session,
      image('fig/plot.png'),
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({ 'fig/plot.png': { mime: 'image/png', data: base64('PLOT') } });
  });
  it('reads an image whose path has a space', async () => {
    memfs.vol.fromJSON({ '/project/fig/my plot.png': 'SPACED' });
    const data = await collectImageData(
      session,
      image('fig/my plot.png'),
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({ 'fig/my plot.png': { mime: 'image/png', data: base64('SPACED') } });
  });
  it('reads an image whose percent-encoded path stands for a space', async () => {
    memfs.vol.fromJSON({ '/project/fig/my plot (1).png': 'SPACED' });
    const data = await collectImageData(
      session,
      image('fig/my%20plot%20(1).png'),
      '/project/index.md',
      '/out',
    );
    // Keyed by the url on the node, which is what the Markdown writer writes.
    expect(data).toEqual({
      'fig/my%20plot%20(1).png': { mime: 'image/png', data: base64('SPACED') },
    });
  });
  it('reads a percent-encoded path from the project root', async () => {
    memfs.vol.fromJSON({ '/project/_static/my plot.png': 'ROOT' });
    const data = await collectImageData(
      session,
      image('/_static/my%20plot.png'),
      '/project/lectures/index.md',
      '/out',
    );
    expect(data).toEqual({
      '/_static/my%20plot.png': { mime: 'image/png', data: base64('ROOT') },
    });
  });
  it('prefers a file named as written over the decoded name', async () => {
    memfs.vol.fromJSON({
      '/project/fig/a%20b.png': 'LITERAL',
      '/project/fig/a b.png': 'DECODED',
    });
    const data = await collectImageData(
      session,
      image('fig/a%20b.png'),
      '/project/index.md',
      '/out',
    );
    expect(data['fig/a%20b.png'].data).toBe(base64('LITERAL'));
  });
  it('reads a file name with a literal percent sign', async () => {
    memfs.vol.fromJSON({ '/project/fig/100%.png': 'PERCENT' });
    const data = await collectImageData(
      session,
      image('fig/100%.png'),
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({ 'fig/100%.png': { mime: 'image/png', data: base64('PERCENT') } });
  });
  it('reads the image file of a figure output from the export folder', async () => {
    memfs.vol.fromJSON({ '/out/files/aaaa.png': 'PLOT', '/out/files/aaaa.txt': 'REPR' });
    const data = await collectImageData(
      session,
      figureOf(output({ 'image/png': 'files/aaaa.png', 'text/plain': 'files/aaaa.txt' })),
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({ 'files/aaaa.png': { mime: 'image/png', data: base64('PLOT') } });
  });
  it('reads the one image of an output that the figure is written with', async () => {
    memfs.vol.fromJSON({ '/out/files/a.png': 'PNG', '/out/files/a.svg': 'SVG' });
    const data = await collectImageData(
      session,
      figureOf(output({ 'image/svg+xml': 'files/a.svg', 'image/png': 'files/a.png' })),
      '/project/index.md',
      '/out',
    );
    expect(Object.keys(data)).toEqual(['files/a.png']);
  });
  it('reads the image of each output of a figure', async () => {
    memfs.vol.fromJSON({ '/out/files/a.png': 'A', '/out/files/b.png': 'B' });
    const data = await collectImageData(
      session,
      figureOf(
        output({ 'image/png': 'files/a.png' }),
        output({ 'text/html': 'files/c.html' }),
        output({ 'image/png': 'files/b.png' }),
      ),
      '/project/index.md',
      '/out',
    );
    expect(Object.keys(data)).toEqual(['files/a.png', 'files/b.png']);
  });
  it('reads the image of an embedded output', async () => {
    memfs.vol.fromJSON({ '/out/files/a.png': 'A' });
    const data = await collectImageData(
      session,
      {
        type: 'root',
        children: [
          {
            type: 'embed',
            children: [{ type: 'outputs', children: [output({ 'image/png': 'files/a.png' })] }],
          },
        ],
      },
      '/project/index.md',
      '/out',
    );
    expect(Object.keys(data)).toEqual(['files/a.png']);
  });
  it('leaves out the outputs that are not in a figure or an embed', async () => {
    memfs.vol.fromJSON({ '/out/files/a.png': 'A' });
    const data = await collectImageData(
      session,
      {
        type: 'root',
        children: [{ type: 'outputs', children: [output({ 'image/png': 'files/a.png' })] }],
      },
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({});
  });
  it('leaves out an image that is not found', async () => {
    memfs.vol.fromJSON({});
    const data = await collectImageData(
      session,
      image('fig/missing%20plot.png'),
      '/project/index.md',
      '/out',
    );
    expect(data).toEqual({});
  });
  it("reads an image pointed at its copy from the page's file, and names it after that file", async () => {
    memfs.vol.fromJSON({ '/project/fig/my plot.png': 'PLOT' });
    const url = './files/my_plot-hash.png';
    const copies = new Map<string, LocalImageCopy>([
      [
        url,
        {
          source: '/project/fig/my plot.png',
          destination: '/out/files/my_plot-hash.png',
          name: 'my plot.png',
        },
      ],
    ]);
    const data = await collectImageData(session, image(url), '/project/index.md', '/out', copies);
    expect(data).toEqual({
      [url]: { mime: 'image/png', data: base64('PLOT'), name: 'my plot.png' },
    });
  });
});

describe('exportOption', () => {
  const VALUES = ['inline', 'attachment', 'reference'] as const;
  const opts = (extra: Record<string, any>) =>
    ({
      format: 'ipynb',
      output: 'out.ipynb',
      articles: [],
      ...extra,
    }) as unknown as ExportWithOutput;
  beforeEach(() => vi.mocked(addWarningForFile).mockClear());

  it('gives the default, the first value, when the option is not set', () => {
    expect(exportOption(session, 'page.md', opts({}), 'images', VALUES)).toBe('inline');
    expect(exportOption(session, 'page.md', opts({ images: null }), 'images', VALUES)).toBe(
      'inline',
    );
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('gives a value that is allowed', () => {
    expect(exportOption(session, 'page.md', opts({ images: 'reference' }), 'images', VALUES)).toBe(
      'reference',
    );
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('reports any other value, and gives the default', () => {
    expect(exportOption(session, 'page.md', opts({ images: 'inlne' }), 'images', VALUES)).toBe(
      'inline',
    );
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      'page.md',
      'Unknown ipynb export option images: "inlne" (use inline, attachment, reference); using inline',
      'warn',
      expect.objectContaining({ ruleId: 'valid-frontmatter-export-list' }),
    );
  });
});
