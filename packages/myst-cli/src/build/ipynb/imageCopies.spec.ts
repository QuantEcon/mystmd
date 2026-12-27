import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeIpynb } from 'myst-to-ipynb';
import { selectAll } from 'unist-util-select';
import { VFile } from 'vfile';
import type { ISession } from '../../session/types.js';
import { addWarningForFile } from '../../utils/addWarningForFile.js';
import { copyReferencedImages, imageCopyName, planLocalImageCopies } from './index';

vi.mock('../../utils/addWarningForFile.js', () => ({ addWarningForFile: vi.fn() }));

const md5 = (content: string) => createHash('md5').update(content).digest('hex');

describe('imageCopyName', () => {
  it("keeps the image's name and adds a hash of its content", () => {
    expect(imageCopyName('plot.png', Buffer.from('PLOT'))).toBe(`plot-${md5('PLOT')}.png`);
  });

  it('reduces the name to ASCII letters, digits, ., _ and -', () => {
    expect(imageCopyName('my plot (1).png', Buffer.from('A'))).toBe(`my_plot_1-${md5('A')}.png`);
    expect(imageCopyName('R&D.png', Buffer.from('A'))).toBe(`R_D-${md5('A')}.png`);
  });

  it('names an image whose name has no ASCII letters or digits "image"', () => {
    expect(imageCopyName('图表.png', Buffer.from('A'))).toBe(`image-${md5('A')}.png`);
  });

  it('drops a leading dot, as Jupyter Server does not serve hidden files', () => {
    expect(imageCopyName('.plot.png', Buffer.from('A'))).toBe(`plot-${md5('A')}.png`);
  });

  it('shortens a long name', () => {
    expect(imageCopyName(`${'a'.repeat(30)}.png`, Buffer.from('A'))).toBe(
      `${'a'.repeat(20)}-${md5('A')}.png`,
    );
  });
});

describe('planLocalImageCopies and copyReferencedImages', () => {
  let project: string;
  let sourceFile: string;
  let exportFolder: string;
  let filesFolder: string;
  let session: ISession;

  const images = (...urls: string[]) => ({
    type: 'root',
    children: urls.map((url) => ({ type: 'image', url }) as { type: string; url: string }),
  });
  /** Plans the copies, then makes those that a notebook writing every image refers to */
  const run = (mdast: any) => {
    const copies = planLocalImageCopies(session, mdast, sourceFile, filesFolder);
    const urls = selectAll('image', mdast).map((image: any) => image.url as string);
    copyReferencedImages(session, sourceFile, copies, new Set(urls));
    return copies;
  };

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-ipynb-images-'));
    sourceFile = path.join(project, 'pages', 'index.md');
    exportFolder = path.join(project, 'exports');
    filesFolder = path.join(exportFolder, 'files');
    fs.mkdirSync(path.join(project, 'pages', 'fig'), { recursive: true });
    fs.mkdirSync(path.join(project, '_static'));
    fs.writeFileSync(path.join(project, 'pages', 'fig', 'plot.png'), 'PLOT');
    fs.writeFileSync(path.join(project, '_static', 'root.png'), 'ROOT');
    session = {
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      sourcePath: () => project,
    } as unknown as ISession;
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
    vi.mocked(addWarningForFile).mockReset();
  });

  it('copies a local image into files/ and points the image at ./files/, named by its content', () => {
    const mdast = images('fig/plot.png');
    run(mdast);
    const [image] = mdast.children;
    // `./files/`, as nbconvert strips a leading `files/`
    expect(image.url).toBe(`./files/plot-${md5('PLOT')}.png`);
    // The copy resolves from the notebook, which is written in the export folder
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('PLOT');
  });

  it('copies an image written from the project root', () => {
    const mdast = images('/_static/root.png');
    run(mdast);
    const [image] = mdast.children;
    expect(image.url).toBe(`./files/root-${md5('ROOT')}.png`);
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('ROOT');
  });

  it('gives a copy the same name in every build, though the file is touched', () => {
    const first = images('fig/plot.png');
    run(first);
    fs.utimesSync(path.join(project, 'pages', 'fig', 'plot.png'), new Date(0), new Date(0));
    const second = images('fig/plot.png');
    run(second);
    expect(second.children[0].url).toBe(first.children[0].url);
    expect(fs.readdirSync(filesFolder)).toHaveLength(1);
  });

  it('copies one file once, however it is written', () => {
    const mdast = images(
      'fig/plot.png',
      'fig/plot.png',
      '/pages/fig/plot.png',
      '../pages/fig/plot.png',
    );
    run(mdast);
    const urls = new Set(mdast.children.map((image) => image.url));
    expect(urls).toEqual(new Set([`./files/plot-${md5('PLOT')}.png`]));
    expect(fs.readdirSync(filesFolder)).toHaveLength(1);
  });

  it('finds an image whose path has a space or a non-ASCII character, written percent-encoded', () => {
    fs.writeFileSync(path.join(project, 'pages', 'fig', 'my plot.png'), 'SPACED');
    fs.writeFileSync(path.join(project, 'pages', 'fig', '图表.png'), 'CHART');
    const mdast = images('fig/my%20plot.png', `fig/${encodeURIComponent('图表')}.png`);
    run(mdast);
    expect(mdast.children.map((image) => image.url)).toEqual([
      `./files/my_plot-${md5('SPACED')}.png`,
      `./files/image-${md5('CHART')}.png`,
    ]);
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('finds an image whose percent-encoded path is too long for the file system, by its own name', () => {
    // 94 bytes on disk, but about 274 percent-encoded, past the 255-byte limit on a name
    const name = '图'.repeat(30);
    fs.writeFileSync(path.join(project, 'pages', 'fig', `${name}.png`), 'LONG');
    const mdast = images(`fig/${encodeURIComponent(name)}.png`);
    run(mdast);
    expect(mdast.children[0].url).toBe(`./files/image-${md5('LONG')}.png`);
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it("points a figure's urlSource at the copy, as the Markdown writer writes that", () => {
    const image = { type: 'image', url: 'fig/plot.png', urlSource: 'fig/plot.png' };
    run({ type: 'root', children: [{ type: 'container', kind: 'figure', children: [image] }] });
    expect(image.url).toBe(`./files/plot-${md5('PLOT')}.png`);
    expect(image.urlSource).toBe(image.url);
  });

  it('returns each copy with the image file and its own name', () => {
    const copies = planLocalImageCopies(session, images('fig/plot.png'), sourceFile, filesFolder);
    expect([...copies]).toEqual([
      [
        `./files/plot-${md5('PLOT')}.png`,
        {
          source: path.join(project, 'pages', 'fig', 'plot.png'),
          destination: path.join(filesFolder, `plot-${md5('PLOT')}.png`),
          name: 'plot.png',
        },
      ],
    ]);
  });

  it('copies only the images the notebook refers to', () => {
    const mdast = images('fig/plot.png', '/_static/root.png');
    const copies = planLocalImageCopies(session, mdast, sourceFile, filesFolder);
    // The first image was embedded as an attachment
    copyReferencedImages(
      session,
      sourceFile,
      copies,
      new Set(['attachment:plot.png', mdast.children[1].url]),
    );
    expect(fs.readdirSync(filesFolder)).toEqual([`root-${md5('ROOT')}.png`]);
  });

  it('copies the images the myst writer writes, a figure placeholder included', () => {
    fs.writeFileSync(path.join(project, 'pages', 'fig', 'still.png'), 'STILL');
    const figure = {
      type: 'container',
      kind: 'figure',
      children: [
        { type: 'image', url: 'fig/plot.png' },
        { type: 'image', url: 'fig/still.png', placeholder: true },
      ],
    };
    const hidden = {
      type: 'block',
      visibility: 'hide',
      children: [{ type: 'image', url: '/_static/root.png' }],
    };
    const mdast = { type: 'root', children: [{ type: 'block', children: [figure] }, hidden] };
    const copies = planLocalImageCopies(session, mdast, sourceFile, filesFolder);
    const imageUrls = new Set<string>();
    writeIpynb(new VFile(), mdast as any, undefined, {
      markdown: 'myst',
      onImageUrl: (url) => imageUrls.add(url),
    });
    copyReferencedImages(session, sourceFile, copies, imageUrls);
    expect(fs.readdirSync(filesFolder).sort()).toEqual([
      `plot-${md5('PLOT')}.png`,
      `still-${md5('STILL')}.png`,
    ]);
  });

  it('leaves remote images and data URLs as they are, and copies nothing', () => {
    const urls = [
      'https://example.com/a.png',
      'http://example.com/b.png',
      'data:image/png;base64,AAAA',
    ];
    const mdast = images(...urls);
    expect(run(mdast).size).toBe(0);
    expect(mdast.children.map((image) => image.url)).toEqual(urls);
    expect(fs.existsSync(exportFolder)).toBe(false);
  });

  it('leaves an image that is already in the export folder, such as one made from an output', () => {
    fs.mkdirSync(filesFolder, { recursive: true });
    fs.writeFileSync(path.join(filesFolder, 'abc123.png'), 'OUTPUT');
    const mdast = images('./files/abc123.png');
    run(mdast);
    expect(mdast.children[0].url).toBe('./files/abc123.png');
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('prefers the page’s image over an export-folder one of the same path', () => {
    fs.mkdirSync(path.join(project, 'pages', 'files'));
    fs.writeFileSync(path.join(project, 'pages', 'files', 'x.png'), 'PAGE');
    fs.mkdirSync(filesFolder, { recursive: true });
    fs.writeFileSync(path.join(filesFolder, 'x.png'), 'OUTPUT');
    const mdast = images('files/x.png');
    run(mdast);
    const [image] = mdast.children;
    expect(image.url).toBe(`./files/x-${md5('PAGE')}.png`);
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('PAGE');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'reports an image that cannot be read, keeps its path, and goes on to the next',
    () => {
      fs.writeFileSync(path.join(project, 'pages', 'fig', 'locked.png'), 'LOCKED');
      fs.chmodSync(path.join(project, 'pages', 'fig', 'locked.png'), 0o000);
      const mdast = images('fig/locked.png', 'fig/plot.png');
      run(mdast);
      expect(mdast.children.map((image) => image.url)).toEqual([
        'fig/locked.png',
        `./files/plot-${md5('PLOT')}.png`,
      ]);
      expect(addWarningForFile).toHaveBeenCalledWith(
        session,
        sourceFile,
        expect.stringContaining('fig/locked.png'),
        'error',
        expect.objectContaining({ ruleId: 'image-copied' }),
      );
    },
  );

  it('reports an image that is not found, and keeps its path', () => {
    const mdast = images('fig/missing.png');
    run(mdast);
    expect(mdast.children[0].url).toBe('fig/missing.png');
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      sourceFile,
      expect.stringContaining('fig/missing.png'),
      'error',
      expect.objectContaining({ ruleId: 'image-exists' }),
    );
  });
});
