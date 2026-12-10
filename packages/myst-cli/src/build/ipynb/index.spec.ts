import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ISession } from '../../session/types.js';
import { addWarningForFile } from '../../utils/addWarningForFile.js';
import { fetchRemoteAsset } from '../../utils/fetchRemoteAsset.js';
import { copyLocalImages } from './index';

vi.mock('../../utils/fetchRemoteAsset.js', () => ({ fetchRemoteAsset: vi.fn() }));
vi.mock('../../utils/addWarningForFile.js', () => ({ addWarningForFile: vi.fn() }));

const COPY = /^files\/[\w-]+-[0-9a-f]+\.png$/;

describe('copyLocalImages', () => {
  let project: string;
  let sourceFile: string;
  let exportFolder: string;
  let session: ISession;

  const run = (mdast: any) =>
    copyLocalImages(session, mdast, sourceFile, path.join(exportFolder, 'files'));
  const images = (...urls: string[]) => ({
    type: 'root',
    children: urls.map((url) => ({ type: 'image', url })),
  });

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-ipynb-images-'));
    sourceFile = path.join(project, 'pages', 'index.md');
    exportFolder = path.join(project, 'exports');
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
    vi.mocked(fetchRemoteAsset).mockReset();
    vi.mocked(addWarningForFile).mockReset();
  });

  it('copies a local image next to the export and points the image at the copy', async () => {
    const mdast = images('fig/plot.png');
    await run(mdast);
    const [image] = mdast.children;
    expect(image.url).toMatch(COPY);
    // The copy resolves from the notebook, which is written in the export folder
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('PLOT');
  });

  it('copies an image written from the project root', async () => {
    const mdast = images('/_static/root.png');
    await run(mdast);
    const [image] = mdast.children;
    expect(image.url).toMatch(COPY);
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('ROOT');
  });

  it('copies an image used twice once', async () => {
    const mdast = images('fig/plot.png', 'fig/plot.png');
    await run(mdast);
    const [first, second] = mdast.children;
    expect(first.url).toMatch(COPY);
    expect(second.url).toBe(first.url);
    expect(fs.readdirSync(path.join(exportFolder, 'files'))).toHaveLength(1);
  });

  it("points a figure's urlSource at the copy, as the Markdown writer writes that", async () => {
    const image = { type: 'image', url: 'fig/plot.png', urlSource: 'fig/plot.png' };
    await run({
      type: 'root',
      children: [{ type: 'container', kind: 'figure', children: [image] }],
    });
    expect(image.url).toMatch(COPY);
    expect(image.urlSource).toBe(image.url);
  });

  it('leaves remote images and data URLs as they are, and copies nothing', async () => {
    const urls = [
      'https://example.com/a.png',
      'http://example.com/b.png',
      'data:image/png;base64,AAAA',
    ];
    const mdast = images(...urls);
    await run(mdast);
    expect(mdast.children.map((image) => image.url)).toEqual(urls);
    expect(fetchRemoteAsset).not.toHaveBeenCalled();
    expect(fs.existsSync(exportFolder)).toBe(false);
  });

  it('leaves an image that is already in the export folder, such as one made from an output', async () => {
    fs.mkdirSync(path.join(exportFolder, 'files'), { recursive: true });
    fs.writeFileSync(path.join(exportFolder, 'files', 'abc123.png'), 'OUTPUT');
    const mdast = images('files/abc123.png');
    await run(mdast);
    expect(mdast.children[0].url).toBe('files/abc123.png');
    expect(addWarningForFile).not.toHaveBeenCalled();
  });

  it('prefers the page’s image over an export-folder one of the same path', async () => {
    fs.mkdirSync(path.join(project, 'pages', 'files'));
    fs.writeFileSync(path.join(project, 'pages', 'files', 'x.png'), 'PAGE');
    fs.mkdirSync(path.join(exportFolder, 'files'), { recursive: true });
    fs.writeFileSync(path.join(exportFolder, 'files', 'x.png'), 'OUTPUT');
    const mdast = images('files/x.png');
    await run(mdast);
    const [image] = mdast.children;
    expect(image.url).toMatch(COPY);
    expect(fs.readFileSync(path.join(exportFolder, image.url), 'utf-8')).toBe('PAGE');
  });

  it('reports an image that is not found, and keeps its path', async () => {
    const mdast = images('fig/missing.png');
    await run(mdast);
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
