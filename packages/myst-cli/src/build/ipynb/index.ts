import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mime from 'mime-types';
import { hashedFileName, isUrl, tic, writeFileToFolder } from 'myst-cli-utils';
import { RuleId } from 'myst-common';
import type { GenericNode, GenericParent } from 'myst-common';
import { FRONTMATTER_ALIASES, PAGE_FRONTMATTER_KEYS } from 'myst-frontmatter';
import { outputImageUrl, writeIpynb } from 'myst-to-ipynb';
import type { IpynbOptions, ImageData } from 'myst-to-ipynb';
import { MAX_CHARS } from 'nbtx';
import { filterKeys } from 'simple-validators';
import { selectAll } from 'unist-util-select';
import { VFile } from 'vfile';
import { finalizeMdast } from '../../process/mdast.js';
import { loadProject } from '../../process/site.js';
import { castSession } from '../../session/cache.js';
import type { ISession } from '../../session/types.js';
import { addWarningForFile } from '../../utils/addWarningForFile.js';
import { logMessagesFromVFile } from '../../utils/logging.js';
import { createTempFolder } from '../../utils/createTempFolder.js';
import { KNOWN_IMAGE_EXTENSIONS, WEB_IMAGE_EXTENSIONS } from '../../utils/resolveExtension.js';
import type { ExportWithOutput, ExportFnOptions } from '../types.js';
import { cleanOutput } from '../utils/cleanOutput.js';
import { getFileContent } from '../utils/getFileContent.js';
import { convertedImageName } from '../../transforms/images.js';
import { getSourceFolder } from '../../transforms/links.js';

/**
 * The url of the export's `files/` folder, as the notebook refers to it. It is
 * `./files/`, not `files/`: nbconvert strips a leading `files/` from the url of
 * an image in a Markdown cell (a convention of the classic Notebook server), so
 * `files/plot.png` would become `plot.png` in its HTML and LaTeX.
 */
const FILES_URL = './files/';

/** The values of the export's `markdown` option, the default first */
const MARKDOWN = ['commonmark', 'myst'] as const;
/** The values of the export's `images` option, the default first */
const IMAGES = ['inline', 'attachment', 'reference', 'site'] as const;

/**
 * The value of one of the export's options, or its default (the first value) when it
 * is not set. Any other value is reported, and the default used.
 */
export function exportOption<T extends string>(
  session: ISession,
  sourceFile: string,
  exportOptions: ExportWithOutput,
  key: string,
  values: readonly T[],
): T {
  const value = (exportOptions as Record<string, any>)[key];
  if (value === undefined || value === null) return values[0];
  if (values.includes(value)) return value;
  addWarningForFile(
    session,
    sourceFile,
    `Unknown ipynb export option ${key}: ${JSON.stringify(value)} (use ${values.join(', ')}); using ${values[0]}`,
    'warn',
    { ruleId: RuleId.validFrontmatterExportList },
  );
  return values[0];
}

export async function runIpynbExport(
  session: ISession,
  sourceFile: string,
  exportOptions: ExportWithOutput,
  opts?: ExportFnOptions,
) {
  const toc = tic();
  const { output, articles } = exportOptions;
  const { clean, projectPath, extraLinkTransformers, execute } = opts ?? {};
  // At this point, export options are resolved to contain one-and-only-one article
  const article = articles[0];
  if (!article?.file) return { tempFolders: [] };
  if (clean) cleanOutput(session, output);
  // A plain export is CommonMark with its images inline, which core Jupyter and Colab show
  const markdown = exportOption(session, sourceFile, exportOptions, 'markdown', MARKDOWN);
  let images = exportOption(session, sourceFile, exportOptions, 'images', IMAGES);
  const articleFile = article.file;
  const readPage = async (mode: (typeof IMAGES)[number]) => {
    const [content] = await getFileContent(session, [articleFile], {
      projectPath,
      // An image written without its extension (`fig.*`) is found as the site finds it, so
      // that `images: site` points at the file the site copies
      imageExtensions: mode === 'site' ? WEB_IMAGE_EXTENSIONS : KNOWN_IMAGE_EXTENSIONS,
      extraLinkTransformers,
      preFrontmatters: [
        filterKeys(article, [...PAGE_FRONTMATTER_KEYS, ...Object.keys(FRONTMATTER_ALIASES)]),
      ],
      execute,
    });
    return content;
  };
  let { mdast, frontmatter } = await readPage(images);
  // The address the website serves its images from, ending in `/`
  const imagesUrl = frontmatter.settings?.myst_to_ipynb?.images_url;
  if (images === 'site' && !imagesUrl) {
    addWarningForFile(
      session,
      sourceFile,
      `ipynb export option images: site needs the address the website serves its images from, in settings.myst_to_ipynb.images_url; writing images inline`,
      'error',
      { ruleId: RuleId.validFrontmatterExportList },
    );
    images = 'inline';
    // The page was read with the site's order for `fig.*`; read it again as a plain export does
    ({ mdast, frontmatter } = await readPage(images));
  }
  if (images === 'site' && !(await isSitePage(session, article.file, projectPath))) {
    addWarningForFile(
      session,
      sourceFile,
      `ipynb export with images: site of a page that is not one of the website's pages, so the website has no copy of its images: ${article.file}`,
      'warn',
      { ruleId: RuleId.ipynbPageOnSite },
    );
  }
  // With `images: site` the images of outputs are the site's, so the export's own copies of
  // them are written to a temporary folder rather than `files/`, and removed
  const imageWriteFolder =
    images === 'site' ? createTempFolder(session) : path.join(path.dirname(output), 'files');
  try {
    await finalizeMdast(session, mdast, frontmatter, article.file, {
      imageWriteFolder,
      imageAltOutputFolder: images === 'site' ? imagesUrl : FILES_URL,
      imageExtensions: KNOWN_IMAGE_EXTENSIONS,
      simplifyFigures: false,
      useExistingImages: true,
    });
  } finally {
    if (images === 'site') fs.rmSync(imageWriteFolder, { recursive: true, force: true });
  }
  pointPageLinksAtWebsite(mdast, frontmatter.settings?.myst_to_ipynb?.site_url);
  const vfile = new VFile();
  vfile.path = output;
  // Build ipynb options from export config
  const ipynbOpts: IpynbOptions = { markdown };
  // A project's header reaches every page; a page's own `header: ''` switches it off.
  const header = frontmatter.settings?.myst_to_ipynb?.header;
  if (header) ipynbOpts.header = header;
  // With `images: site` the notebook refers to the website's copies, and needs no copy of its own
  ipynbOpts.images = images === 'site' ? 'reference' : images;
  let copies = new Map<string, LocalImageCopy>();
  let notOnSite: ImageNotOnSite[] = [];
  if (images === 'site') {
    notOnSite = pointImagesAtWebsite(
      session,
      mdast,
      article.file,
      path.dirname(output),
      imagesUrl as string,
    );
  } else {
    // Every local image points at a copy in `files/`, which is made once the notebook
    // is written, if the notebook still refers to it rather than embedding it
    copies = planLocalImageCopies(session, mdast, article.file, imageWriteFolder);
  }
  if (images === 'inline' || images === 'attachment') {
    // Collect image data from the AST — read files and base64-encode
    ipynbOpts.imageData = await collectImageData(
      session,
      mdast,
      article.file,
      path.dirname(output),
      copies,
    );
  }
  const mdOut = writeIpynb(vfile, mdast as any, frontmatter, ipynbOpts);
  logMessagesFromVFile(session, mdOut);
  if (images === 'site') {
    warnImagesNotOnSite(session, article.file, notOnSite, mdOut.result as string);
    warnOutputImagesNotOnSite(session, article.file, mdast, mdOut.result as string);
  }
  copyReferencedImages(session, article.file, copies, mdOut.result as string);
  session.log.info(toc(`📓 Exported IPYNB in %s, copying to ${output}`));
  writeFileToFolder(output, mdOut.result as string);
  return { tempFolders: [] };
}

function decodePath(relativeUrl: string): string {
  try {
    return decodeURIComponent(relativeUrl);
  } catch {
    return relativeUrl; // Not percent-encoded, e.g. a file name with a literal `%`
  }
}

/**
 * Whether `file` is a file. A path the system refuses (too long, a NUL from `%00`)
 * is not one, so that the next way of writing the path is still tried.
 */
function isFile(file: string): boolean {
  try {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return false;
  }
}

/** A local image's copy in the export's `files/` folder */
export type LocalImageCopy = {
  /** The image file the page refers to */
  source: string;
  /** Where the copy is written */
  destination: string;
  /** The image file's own name, which an attachment made from it keeps */
  name: string;
};

/**
 * The name of an image's copy: its own name, reduced to ASCII letters, digits,
 * `.`, `_` and `-` (as attachment names are), and a hash of its content. So
 * `my plot.png` becomes `my_plot-<hash>.png` and `.plot.png` `plot-<hash>.png`, a
 * file gets the same name in every checkout and build, and two paths to one file give one copy.
 */
export function imageCopyName(name: string, content: Buffer): string {
  const { name: stem, ext } = path.parse(name);
  const safe = (part: string) => part.replace(/[^A-Za-z0-9._-]+/g, '_');
  const safeStem =
    safe(stem)
      // No leading `.`: Jupyter Server doesn't serve hidden files
      .replace(/^[._]+|_+$/g, '')
      .slice(0, 20) || 'image';
  const hash = createHash('md5').update(content).digest('hex');
  return `${safeStem}-${hash}${safe(ext)}`;
}

/**
 * A link to a page of the project holds the page's path on the website, such as `/other`,
 * which leads nowhere from a notebook. With `siteUrl`, the website's address ending in
 * `/`, point it at the page there, and a reference into another page too. Without it,
 * write the link as its text.
 */
export function pointPageLinksAtWebsite(node: GenericNode, siteUrl?: string) {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    pointPageLinksAtWebsite(child, siteUrl);
    if (child.internal && child.url) {
      if (siteUrl) child.url = `${siteUrl}${child.url.replace(/^\//, '')}`;
      else if (child.type === 'link') return child.children ?? [];
      // Such as a card's link
      else delete child.url;
    } else if (siteUrl && child.type === 'crossReference' && child.remote && child.url) {
      // One into another MyST project has its website's address already
      if (child.remoteBaseUrl) return [child];
      // Otherwise it becomes a reference into a website, like one `embedTransform` copies
      child.remoteBaseUrl = siteUrl.slice(0, -1);
      const anchor = child.html_id ?? child.identifier;
      // The Markdown writer writes a reference's `urlSource`
      child.urlSource = `${child.remoteBaseUrl}${child.url}${anchor ? `#${anchor}` : ''}`;
    }
    return [child];
  });
}

/**
 * Point each of the page's local images at the url that `urlOf` gives for its file,
 * which is asked once for each file.
 *
 * The notebook is written away from the page, so an image's path relative to the
 * page leads nowhere from the notebook. A path written with a space or a
 * non-ASCII character is percent-encoded on the node, so the decoded path is
 * looked for too. Remote images and `data:` URLs resolve from anywhere, and an
 * image already in the export folder is found from the notebook; both are left as
 * they are. An image that is not found, or whose file `urlOf` can't read, is
 * reported, and keeps its path. `onFound` is called for each local image that is
 * found, with the folder its path is relative to.
 */
function pointLocalImages(
  session: ISession,
  mdast: GenericParent,
  sourceFile: string,
  exportFolder: string,
  urlOf: (source: string) => string,
  onFound?: (image: GenericNode, url: string, sourceFolder: string) => void,
) {
  const urls = new Map<string, string>(); // image file → its url
  (selectAll('image', mdast) as GenericNode[]).forEach((image) => {
    const url: string = image.urlSource || image.url;
    if (!url || isUrl(url) || url.startsWith('data:')) return;
    const paths = [...new Set([url, decodePath(url)])];
    const sourceFolder = getSourceFolder(url, sourceFile, session.sourcePath());
    let source: string | undefined;
    try {
      source = paths
        .map((relative) => path.join(sourceFolder, relative))
        .find((file) => isFile(file));
      if (source && !urls.has(source)) urls.set(source, urlOf(source));
    } catch (err) {
      // An image that can't be read (no permission) keeps its path
      const reason = (err as NodeJS.ErrnoException).code ?? (err as Error).message;
      addWarningForFile(session, sourceFile, `Cannot read image "${url}" (${reason})`, 'error', {
        position: image.position,
        ruleId: RuleId.imageCopied,
      });
      return;
    }
    if (!source) {
      if (paths.some((relative) => fs.existsSync(path.join(exportFolder, relative)))) {
        onFound?.(image, url, sourceFolder);
        return;
      }
      addWarningForFile(
        session,
        sourceFile,
        `Cannot find image "${url}" in ${sourceFolder}`,
        'error',
        {
          position: image.position,
          ruleId: RuleId.imageExists,
        },
      );
      return;
    }
    onFound?.(image, url, sourceFolder);
    const newUrl = urls.get(source) as string;
    image.url = newUrl;
    // The Markdown writer writes a figure's `urlSource` rather than its `url`
    if (image.urlSource) image.urlSource = newUrl;
  });
}

/**
 * Point each of the page's local images at a copy in the export's `files/`
 * folder, the folder the images made from outputs are written to, and return the
 * copies to make, by url. Images are found as `pointLocalImages` finds them.
 */
export function planLocalImageCopies(
  session: ISession,
  mdast: GenericParent,
  sourceFile: string,
  imageWriteFolder: string,
): Map<string, LocalImageCopy> {
  const copies = new Map<string, LocalImageCopy>();
  pointLocalImages(session, mdast, sourceFile, path.dirname(imageWriteFolder), (source) => {
    const name = path.basename(source);
    const copyName = imageCopyName(name, fs.readFileSync(source));
    const url = `${FILES_URL}${copyName}`;
    copies.set(url, { source, destination: path.join(imageWriteFolder, copyName), name });
    return url;
  });
  return copies;
}

/**
 * The name of a website's copy of an image: the name a site build gives the copy it makes
 * (`hashedFileName`), or, for an image in a format browsers can't show, the name of the
 * copy the site build converts it to.
 */
export function websiteImageName(source: string): string {
  return convertedImageName(hashedFileName(source), WEB_IMAGE_EXTENSIONS);
}

/**
 * A file name written as a url path segment: percent-encoded, with `(` and `)` encoded
 * too, so that the url can't end a Markdown link early.
 *
 * A name shortened in the middle of a character that takes two UTF-16 units (an emoji)
 * keeps half of it, which the file system writes as U+FFFD, and which can't be encoded;
 * so it is written as U+FFFD here too.
 */
export function encodeUrlName(name: string): string {
  const wellFormed = name.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '�',
  );
  return encodeURIComponent(wellFormed).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/**
 * Point each of the page's local images at the website's copy of it, for `images: site`:
 * `imagesUrl`, the address the website serves its images from (ending in `/`), followed
 * by the copy's name (`websiteImageName`). Nothing is copied. Images are found as
 * `pointLocalImages` finds them.
 *
 * A site build looks for an image only by its path as written, relative to the same
 * folder, so an image the export finds otherwise has no copy on the website: one whose
 * path is percent-encoded on the node (`my%20plot.png`, from Markdown image syntax), or
 * one found in the export folder. These are returned, for `warnImagesNotOnSite` to
 * report once the notebook is written.
 */
export function pointImagesAtWebsite(
  session: ISession,
  mdast: GenericParent,
  sourceFile: string,
  exportFolder: string,
  imagesUrl: string,
): ImageNotOnSite[] {
  const notOnSite: ImageNotOnSite[] = [];
  pointLocalImages(
    session,
    mdast,
    sourceFile,
    exportFolder,
    (source) => `${imagesUrl}${encodeUrlName(websiteImageName(source))}`,
    (image, url, sourceFolder) => {
      // As `saveImageInStaticFolder` looks for it
      const siteFile = path.join(sourceFolder, url);
      if (!fs.existsSync(siteFile)) notOnSite.push({ image, path: url, siteFile });
    },
  );
  return notOnSite;
}

/**
 * An image the website has no copy of: its node, its path as written, and where a site
 * build looks for it
 */
export type ImageNotOnSite = { image: GenericNode; path: string; siteFile: string };

/**
 * Report each image the website has no copy of (from `pointImagesAtWebsite`) that the
 * notebook refers to, by the url its node now holds. The notebook leaves some of the
 * page out, such as a block with `visibility: hide` or `remove`, and an image there is
 * not reported.
 */
export function warnImagesNotOnSite(
  session: ISession,
  sourceFile: string,
  notOnSite: ImageNotOnSite[],
  notebook: string,
) {
  notOnSite.forEach(({ image, path: url, siteFile }) => {
    if (!notebook.includes(image.url)) return;
    addWarningForFile(
      session,
      sourceFile,
      `The website has no copy of image "${url}": a site build looks for it at ${siteFile}`,
      'warn',
      {
        position: image.position,
        ruleId: RuleId.ipynbImagesOnSite,
        note:
          decodePath(url) !== url
            ? 'A site build does not decode a percent-encoded path'
            : undefined,
      },
    );
  });
}

/**
 * Whether `file` is one of the pages of the project's website, whose images a site build
 * copies.
 */
export async function isSitePage(
  session: ISession,
  file: string,
  projectPath?: string,
): Promise<boolean> {
  const { pages } = await loadProject(session, projectPath ?? path.resolve('.'));
  return pages.some((page) => path.resolve(page.file) === path.resolve(file));
}

/**
 * Report, for `images: site`, each image of a figure's output that the notebook refers to
 * and that the website has no file for: an SVG of up to nbtx's `MAX_CHARS` characters,
 * which a site build keeps in its page. The export writes a file for every output.
 */
export function warnOutputImagesNotOnSite(
  session: ISession,
  sourceFile: string,
  mdast: GenericParent,
  notebook: string,
) {
  const cache = castSession(session);
  (selectAll('container[kind=figure] output', mdast) as GenericNode[]).forEach((output) => {
    const url = outputImageUrl(output);
    if (!url || !notebook.includes(url)) return;
    const [mimeType, item] =
      Object.entries(output.jupyter_data.data as Record<string, any>).find(
        ([, data]) => data?.path === url,
      ) ?? [];
    if (!mimeType?.startsWith('image/svg') || !item?.hash) return;
    const content = cache.$outputs[item.hash]?.[0];
    if (content === undefined || content.length > MAX_CHARS) return;
    addWarningForFile(
      session,
      sourceFile,
      `The website has no file for the SVG image of a cell's output (${url}): a site build keeps an SVG of up to ${MAX_CHARS} characters in its page`,
      'warn',
      { position: output.position, ruleId: RuleId.ipynbImagesOnSite },
    );
  });
}

/**
 * Make the copies that the written notebook refers to. An embedded image needs no
 * copy, and neither does one the notebook leaves out.
 */
export function copyReferencedImages(
  session: ISession,
  sourceFile: string,
  copies: Map<string, LocalImageCopy>,
  notebook: string,
) {
  copies.forEach(({ source, destination }, url) => {
    // A copy's name holds a hash of its content, so one already there is the same image
    if (!notebook.includes(url) || fs.existsSync(destination)) return;
    try {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    } catch {
      addWarningForFile(
        session,
        sourceFile,
        `Error copying image "${source}" to ${path.dirname(destination)}`,
        'error',
        { ruleId: RuleId.imageCopied },
      );
    }
  });
}

/**
 * Collect base64-encoded image data from the mdast tree, for `images: inline` and
 * `images: attachment`.
 *
 * Walks all image nodes via `selectAll('image', mdast)`, and the outputs of figures,
 * whose image `markdown: commonmark` writes as an image of its file. It resolves their
 * filesystem paths using `getSourceFolder` (handles both absolute `/_static/...`
 * and relative paths), reads the files, and base64-encodes them into a map.
 *
 * The returned `Record<url, ImageData>` is passed to `writeIpynb` as
 * `options.imageData`, where `embedImages` rewrites each Markdown cell's image nodes
 * to use the data.
 *
 * Remote URLs (http/https) and data URIs are skipped — only local files are embedded.
 *
 * URLs are resolved against the source file's folder first; if not found
 * there, against the export output folder — `finalizeMdast` rewrites
 * generated images (e.g. executed notebook outputs) to `./files/...` web
 * paths under the output folder, so those only exist at the output side.
 */
export async function collectImageData(
  session: ISession,
  mdast: any,
  sourceFile: string,
  outputFolder: string,
  copies?: Map<string, LocalImageCopy>,
): Promise<Record<string, ImageData>> {
  const imageData: Record<string, ImageData> = {};
  const imageUrls = (selectAll('image', mdast) as any[]).map((img) => img.url ?? img.urlSource);
  const outputUrls = (selectAll('container[kind=figure] output', mdast) as GenericNode[]).flatMap(
    (output) => outputImageUrl(output) ?? [],
  );
  const sourcePath = session.sourcePath();
  const seen = new Set<string>();

  const tasks = [...imageUrls, ...outputUrls].map(async (url) => {
    if (
      !url ||
      url.startsWith('http://') ||
      url.startsWith('https://') ||
      url.startsWith('data:')
    ) {
      return;
    }
    if (seen.has(url)) return; // already processed
    seen.add(url);

    // An image pointed at its copy is read from the page's file, and an attachment
    // made from it keeps the file's own name
    const copy = copies?.get(url);
    if (copy) {
      try {
        const buffer = await fs.promises.readFile(copy.source);
        const mimeType = (mime.lookup(copy.source) || 'application/octet-stream') as string;
        imageData[url] = { mime: mimeType, data: buffer.toString('base64'), name: copy.name };
      } catch (err) {
        session.log.warn(
          `Could not read image for embedding: ${copy.source} (${(err as NodeJS.ErrnoException).code})`,
        );
      }
      return;
    }

    const sourceFolder = getSourceFolder(url, sourceFile, sourcePath);
    const relativeUrl = url.replace(/^[/\\]+/, '');
    // A path written with a space is percent-encoded on the node (`my%20plot.png`),
    // so look for the decoded file name too.
    const relativeUrls = [...new Set([relativeUrl, decodePath(relativeUrl)])];
    const candidates = [sourceFolder, outputFolder].flatMap((folder) =>
      relativeUrls.map((relative) => path.join(folder, relative)),
    );

    for (const filePath of candidates) {
      try {
        const buffer = await fs.promises.readFile(filePath);
        const mimeType = (mime.lookup(filePath) || 'application/octet-stream') as string;
        imageData[url] = {
          mime: mimeType,
          data: buffer.toString('base64'),
        };
        return;
      } catch (err) {
        // Missing files fall through to the next candidate quietly;
        // other failures (EACCES, EISDIR, ...) are surfaced. Embedding
        // stays best-effort either way — the image is left as a path.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          session.log.warn(
            `Could not read image for embedding: ${filePath} (${(err as NodeJS.ErrnoException).code})`,
          );
        }
      }
    }
    session.log.debug(`Image not found for embedding: ${url} (tried: ${candidates.join(', ')})`);
  });
  await Promise.all(tasks);

  return imageData;
}
