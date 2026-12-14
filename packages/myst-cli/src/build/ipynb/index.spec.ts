import { beforeEach, describe, expect, it, vi } from 'vitest';
import memfs from 'memfs';
import { collectImageData } from './index';
import type { LocalImageCopy } from './index';
import type { ISession } from '../../session/types.js';

vi.mock('fs', () => ({ ['default']: memfs.fs }));

beforeEach(() => memfs.vol.reset());

const session = {
  sourcePath: () => '/project',
  log: { warn: vi.fn(), debug: vi.fn() },
} as unknown as ISession;

const image = (url: string) => ({ type: 'root', children: [{ type: 'image', url }] });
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
