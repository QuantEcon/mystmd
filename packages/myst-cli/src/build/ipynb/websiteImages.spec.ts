import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeIpynb } from 'myst-to-ipynb';
import { VFile } from 'vfile';
import type { ISession } from '../../session/types.js';
import { transformImageFormats, transformImagesToDisk } from '../../transforms/images.js';
import { addWarningForFile } from '../../utils/addWarningForFile.js';
import { WEB_IMAGE_EXTENSIONS } from '../../utils/resolveExtension.js';
import { castSession } from '../../session/cache.js';
import { loadProject } from '../../process/site.js';
import {
  encodeUrlName,
  isSitePage,
  pointImagesAtWebsite,
  warnImagesNotOnSite,
  warnOutputImagesNotOnSite,
  websiteImageName,
} from './index';

vi.mock('../../utils/addWarningForFile.js', () => ({ addWarningForFile: vi.fn() }));
vi.mock('../../process/site.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../process/site.js')>()),
  loadProject: vi.fn(),
}));
// The site build converts images with imagemagick and ffmpeg. Here each conversion writes
// an empty file where the command writes its output (its last word), so that the site's
// own code names the converted copy without the tools.
vi.mock('myst-cli-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('myst-cli-utils')>()),
  makeExecutable: (command: string) => async () => {
    fs.writeFileSync(command.split(' ').pop() as string, '');
  },
}));
vi.mock('../../utils/imagemagick.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/imagemagick.js')>()),
  isImageMagickAvailable: () => true,
}));
vi.mock('../../utils/ffmpeg.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/ffmpeg.js')>()),
  isFfmpegAvailable: () => true,
}));

const ADDRESS = 'https://example.org/build/';

/** The image urls a page's notebook is written with */
const writtenUrls = (mdast: any, markdown: 'commonmark' | 'myst' = 'commonmark') => {
  const urls = new Set<string>();
  // The myst writer may change the tree it is given
  writeIpynb(new VFile(), structuredClone(mdast), undefined, {
    markdown,
    images: 'reference',
    onImageUrl: (url) => urls.add(url),
  });
  return urls;
};

describe('images: site names the website copy of each image as the site build does', () => {
  let project: string;
  let sourceFile: string;
  let publicFolder: string;
  let session: ISession;

  const images = (...urls: string[]) => ({
    type: 'root',
    children: urls.map((url) => ({ type: 'image', url, urlSource: url })),
  });
  /** Write a file in the project and return its path */
  const write = (relative: string, content: string) => {
    const file = path.join(project, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  /** The urls the site build gives the images, as its pages write them */
  const siteUrls = async (...urls: string[]) => {
    const mdast = images(...urls);
    await transformImagesToDisk(session, mdast as any, sourceFile, publicFolder, {
      altOutputFolder: '/',
      imageExtensions: WEB_IMAGE_EXTENSIONS,
    });
    await transformImageFormats(session, mdast as any, sourceFile, publicFolder, {
      altOutputFolder: '/',
      imageExtensions: WEB_IMAGE_EXTENSIONS,
    });
    return mdast.children.map((image) => image.url);
  };
  /** The names, decoded, that `images: site` writes after the address */
  const exportNames = (...urls: string[]) => {
    const mdast = images(...urls);
    pointImagesAtWebsite(session, mdast as any, sourceFile, path.join(project, 'exports'), ADDRESS);
    return mdast.children.map((image) => {
      expect(image.url.startsWith(ADDRESS)).toBe(true);
      expect(image.urlSource).toBe(image.url);
      return decodeURIComponent(image.url.slice(ADDRESS.length));
    });
  };

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-ipynb-website-'));
    sourceFile = path.join(project, 'pages', 'index.md');
    publicFolder = path.join(project, '_build', 'site', 'public');
    session = {
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      sourcePath: () => project,
    } as unknown as ISession;
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
    vi.mocked(addWarningForFile).mockReset();
  });

  it.each([
    ['a plain name', 'fig/plot.png'],
    ['a name with more than one dot', 'fig/fig.v2.png'],
    ['a name with spaces and brackets', 'fig/my plot (1).png'],
    ['a non-ASCII name', 'fig/Ünïcodé 图.png'],
    ['a name longer than 20 characters', 'fig/a-rather-long-figure-name.svg'],
    ['a path from the project root', '/img/root.gif'],
    ['an upper-case extension the site keeps', 'fig/PHOTO.JPG'],
  ])('%s', async (_, url) => {
    write(path.join(url.startsWith('/') ? '' : 'pages', url), `content of ${url}`);
    const [siteUrl] = await siteUrls(url);
    const [name] = exportNames(url);
    expect(`/${name}`).toBe(siteUrl);
    expect(fs.existsSync(path.join(publicFolder, name))).toBe(true);
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('a name cut in the middle of an emoji, which the file system writes with U+FFFD', async () => {
    // The emoji takes characters 20 and 21, so the site's 20-character name keeps half of it
    const url = `fig/${'a'.repeat(19)}😀 plot.png`;
    write(path.join('pages', url), 'EMOJI');
    await siteUrls(url);
    const [name] = exportNames(url);
    expect(name.startsWith(`${'a'.repeat(19)}�-`)).toBe(true);
    expect(fs.readdirSync(publicFolder)).toEqual([name]);
  });

  it.each([
    ['a TIFF, converted to PNG', 'fig/scan.tiff', '.png'],
    ['a TIF, converted to PNG', 'fig/scan.tif', '.png'],
    ['a PDF, converted to PNG', 'fig/chart.pdf', '.png'],
    ['an EPS, converted to PNG', 'fig/old.eps', '.png'],
    ['a MOV, converted to MP4', 'fig/clip.mov', '.mp4'],
    ['an AVI, converted to MP4', 'fig/clip.avi', '.mp4'],
    ['a name with more than one dot, converted', 'fig/scan.v2.tiff', '.png'],
    ['an upper-case TIFF, which the site does not convert', 'fig/SCAN.TIFF', '.TIFF'],
  ])('%s', async (_, url, ext) => {
    write(path.join('pages', url), `content of ${url}`);
    const [siteUrl] = await siteUrls(url);
    const [name] = exportNames(url);
    expect(`/${name}`).toBe(siteUrl);
    expect(path.extname(name)).toBe(ext);
    expect(fs.existsSync(path.join(publicFolder, name))).toBe(true);
  });

  it('gives the same name to one image written two ways', () => {
    write('pages/fig/plot.png', 'PLOT');
    const [one, two] = exportNames('fig/plot.png', '/pages/fig/plot.png');
    expect(one).toBe(two);
    expect(one).toBe(websiteImageName(path.join(project, 'pages', 'fig', 'plot.png')));
  });
});

describe('pointImagesAtWebsite', () => {
  let project: string;
  let sourceFile: string;
  let exportFolder: string;
  let session: ISession;

  const images = (...urls: string[]) => ({
    type: 'root',
    children: urls.map((url) => ({ type: 'image', url }) as { type: string; url: string }),
  });
  const run = (mdast: any) =>
    pointImagesAtWebsite(session, mdast, sourceFile, exportFolder, ADDRESS);
  /** Point the images at the website, then report those it has no copy of that the notebook refers to */
  const runAndReport = (mdast: any, markdown?: 'commonmark' | 'myst') => {
    const notOnSite = run(mdast);
    warnImagesNotOnSite(session, sourceFile, notOnSite, writtenUrls(mdast, markdown));
    return notOnSite;
  };

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-ipynb-website-'));
    sourceFile = path.join(project, 'pages', 'index.md');
    exportFolder = path.join(project, 'exports');
    fs.mkdirSync(path.join(project, 'pages', 'fig'), { recursive: true });
    fs.writeFileSync(path.join(project, 'pages', 'fig', 'plot.png'), 'PLOT');
    fs.writeFileSync(path.join(project, 'pages', 'fig', 'my plot.png'), 'SPACED');
    session = {
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      sourcePath: () => project,
    } as unknown as ISession;
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
    vi.mocked(addWarningForFile).mockReset();
  });

  it('copies nothing', () => {
    run(images('fig/plot.png'));
    expect(fs.existsSync(exportFolder)).toBe(false);
    expect(fs.readdirSync(path.join(project, 'pages', 'fig')).sort()).toEqual([
      'my plot.png',
      'plot.png',
    ]);
  });

  it('points the image, and a figure image written from urlSource, at the address', () => {
    const mdast = {
      type: 'root',
      children: [
        { type: 'image', url: 'fig/plot.png' },
        { type: 'image', url: 'fig/plot.png', urlSource: 'fig/plot.png' },
      ],
    };
    run(mdast);
    const url = `${ADDRESS}${websiteImageName(path.join(project, 'pages', 'fig', 'plot.png'))}`;
    expect(mdast.children[0]).toEqual({ type: 'image', url });
    expect(mdast.children[1]).toEqual({ type: 'image', url, urlSource: url });
  });

  it('leaves remote images and data URLs as they are', () => {
    const mdast = images('https://example.com/a.png', 'data:image/png;base64,AAAA');
    run(mdast);
    expect(mdast.children.map((image) => image.url)).toEqual([
      'https://example.com/a.png',
      'data:image/png;base64,AAAA',
    ]);
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('reports an image that is not found, which keeps its path', () => {
    const mdast = images('fig/missing.png');
    run(mdast);
    expect(mdast.children[0].url).toBe('fig/missing.png');
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      sourceFile,
      expect.stringContaining('Cannot find image "fig/missing.png"'),
      'error',
      expect.anything(),
    );
  });

  it('points a percent-encoded path at the address, and reports that the site has no copy', () => {
    const mdast = images('fig/my%20plot.png');
    runAndReport(mdast);
    expect(mdast.children[0].url).toMatch(
      /^https:\/\/example\.org\/build\/my%20plot-[a-f0-9]{32}\.png$/,
    );
    expect(addWarningForFile).toHaveBeenCalledTimes(1);
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      sourceFile,
      expect.stringContaining('The website has no copy of image "fig/my%20plot.png"'),
      'warn',
      expect.objectContaining({
        ruleId: 'ipynb-images-on-site',
        note: expect.stringContaining('percent-encoded'),
      }),
    );
  });

  it('reports an image found only in the export folder, which keeps its path', () => {
    fs.mkdirSync(exportFolder);
    fs.writeFileSync(path.join(exportFolder, 'made.png'), 'MADE');
    const mdast = images('made.png');
    runAndReport(mdast);
    expect(mdast.children[0].url).toBe('made.png');
    expect(addWarningForFile).toHaveBeenCalledTimes(1);
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      sourceFile,
      expect.stringContaining('The website has no copy of image "made.png"'),
      'warn',
      expect.objectContaining({ ruleId: 'ipynb-images-on-site', note: undefined }),
    );
  });

  it('does not report an image the site finds, a path with a space written as a space', () => {
    expect(runAndReport(images('fig/plot.png', 'fig/my plot.png', '/pages/fig/plot.png'))).toEqual(
      [],
    );
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('reports nothing before the notebook is written', () => {
    fs.mkdirSync(exportFolder);
    fs.writeFileSync(path.join(exportFolder, 'made.png'), 'MADE');
    expect(run(images('fig/my%20plot.png', 'made.png'))).toHaveLength(2);
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  const block = (url: string, visibility?: string) => ({
    type: 'block',
    ...(visibility ? { visibility } : {}),
    children: [{ type: 'paragraph', children: [{ type: 'image', url }] }],
  });
  /** The paths of the images reported as not on the website */
  const reported = () =>
    vi.mocked(addWarningForFile).mock.calls.map((call) => /image "(.*)":/.exec(call[2])?.[1]);
  /** Put an image in the export folder only, where a site build doesn't look */
  const madeByExport = (name: string) => {
    fs.mkdirSync(exportFolder, { recursive: true });
    fs.writeFileSync(path.join(exportFolder, name), name);
  };

  it.each(['commonmark', 'myst'] as const)(
    'reports an image whose url %s Markdown escapes',
    (markdown) => {
      const names = ['made(1).png', 'a&b.png', 'x_[y]_.png', 'a b.png'];
      names.forEach(madeByExport);
      runAndReport({ type: 'root', children: names.map((name) => block(name)) }, markdown);
      expect(reported()).toEqual(names);
    },
  );

  it.each(['commonmark', 'myst'] as const)(
    'reports a figure whose url and urlSource differ, in %s Markdown',
    (markdown) => {
      madeByExport('made.png');
      const image = { type: 'image', url: 'other.png', urlSource: 'made.png' };
      const figure = { type: 'container', kind: 'figure', children: [image] };
      runAndReport({ type: 'root', children: [{ type: 'block', children: [figure] }] }, markdown);
      expect(reported()).toEqual(['made.png']);
    },
  );

  it('does not report a left out image whose url is part of a written one, or shown in code', () => {
    ['plot.png', 'myplot.png', 'shown.png'].forEach(madeByExport);
    const code = {
      type: 'block',
      children: [{ type: 'code', value: '![](shown.png)' }],
    };
    runAndReport({
      type: 'root',
      children: [block('myplot.png'), code, block('plot.png', 'hide'), block('shown.png', 'hide')],
    });
    expect(reported()).toEqual(['myplot.png']);
  });

  it('does not report an image in a block the notebook leaves out (visibility hide or remove)', () => {
    madeByExport('made.png');
    const mdast = {
      type: 'root',
      children: [
        block('made.png'),
        block('fig/my%20plot.png', 'hide'),
        block('fig/my%20plot.png', 'remove'),
      ],
    };
    expect(runAndReport(mdast)).toHaveLength(3);
    expect(addWarningForFile).toHaveBeenCalledTimes(1);
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      sourceFile,
      expect.stringContaining('The website has no copy of image "made.png"'),
      'warn',
      expect.anything(),
    );
  });
});

describe('warnOutputImagesNotOnSite', () => {
  let session: ISession;
  /** A figure of one output, which holds an image of each MIME type with the given content */
  const figureOf = (images: Record<string, string>) => {
    const cache = castSession(session);
    const data: Record<string, any> = {};
    Object.entries(images).forEach(([mime, content], i) => {
      const hash = `hash${i}`;
      cache.$outputs[hash] = [content, { contentType: mime, encoding: 'utf8' }];
      const ext = mime === 'image/png' ? '.png' : '.svg';
      data[mime] = { content_type: mime, hash, path: `${ADDRESS}${hash}${ext}` };
    });
    return {
      type: 'root',
      children: [
        {
          type: 'container',
          kind: 'figure',
          children: [
            {
              type: 'outputs',
              children: [{ type: 'output', jupyter_data: { output_type: 'display_data', data } }],
            },
          ],
        },
      ],
    };
  };
  beforeEach(() => {
    session = { log: { debug: vi.fn() } } as unknown as ISession;
  });

  afterEach(() => {
    vi.mocked(addWarningForFile).mockReset();
  });

  it('reports a small SVG, which a site build keeps in its page', () => {
    const mdast = figureOf({ 'image/svg+xml': '<svg/>' });
    warnOutputImagesNotOnSite(session, 'page.md', mdast as any, writtenUrls(mdast));
    expect(addWarningForFile).toHaveBeenCalledTimes(1);
    expect(addWarningForFile).toHaveBeenCalledWith(
      session,
      'page.md',
      expect.stringContaining(`(${ADDRESS}hash0.svg)`),
      'warn',
      expect.objectContaining({ ruleId: 'ipynb-images-on-site' }),
    );
  });

  it('reports an SVG of exactly 25000 characters, and not one longer', () => {
    const exact = figureOf({ 'image/svg+xml': 'x'.repeat(25000) });
    warnOutputImagesNotOnSite(session, 'page.md', exact as any, writtenUrls(exact));
    expect(addWarningForFile).toHaveBeenCalledTimes(1);
    vi.mocked(addWarningForFile).mockReset();
    const longer = figureOf({ 'image/svg+xml': 'x'.repeat(25001) });
    warnOutputImagesNotOnSite(session, 'page.md', longer as any, writtenUrls(longer));
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('does not report a PNG, which a site build always writes to a file', () => {
    const mdast = figureOf({ 'image/png': 'iVBORw0KGgo=', 'image/svg+xml': '<svg/>' });
    warnOutputImagesNotOnSite(session, 'page.md', mdast as any, writtenUrls(mdast));
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('does not report an image the notebook does not refer to', () => {
    const mdast = figureOf({ 'image/svg+xml': '<svg/>' });
    warnOutputImagesNotOnSite(session, 'page.md', mdast as any, new Set());
    expect(addWarningForFile).not.toHaveBeenCalled();
  });
});

describe('isSitePage', () => {
  const session = {} as ISession;
  beforeEach(() => {
    vi.mocked(loadProject).mockResolvedValue({
      project: {},
      pages: [
        { file: '/project/index.md', slug: 'index', level: 1 },
        { file: '/project/chapter/one.md', slug: 'one', level: 2 },
      ],
    } as any);
  });

  it("is true for one of the project's pages, however its path is written", async () => {
    expect(await isSitePage(session, '/project/chapter/one.md', '/project')).toBe(true);
    expect(await isSitePage(session, '/project/chapter/../index.md', '/project')).toBe(true);
    expect(loadProject).toHaveBeenCalledWith(session, '/project');
  });

  it('is false for a page that is not in the table of contents', async () => {
    expect(await isSitePage(session, '/project/draft.md', '/project')).toBe(false);
  });
});

describe('encodeUrlName', () => {
  it('percent-encodes a name, brackets included', () => {
    expect(encodeUrlName('my plot (1)-abc.png')).toBe('my%20plot%20%281%29-abc.png');
    expect(encodeUrlName('图-abc.png')).toBe('%E5%9B%BE-abc.png');
  });

  it('writes half of an emoji as U+FFFD, as the file system does', () => {
    expect(encodeUrlName('a\uD83D-abc.png')).toBe('a%EF%BF%BD-abc.png');
    expect(encodeUrlName('a\uDE00-abc.png')).toBe('a%EF%BF%BD-abc.png');
    expect(encodeUrlName('a😀-abc.png')).toBe('a%F0%9F%98%80-abc.png');
  });
});
