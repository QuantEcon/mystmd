import fs from 'node:fs';
import path from 'node:path';
import mime from 'mime-types';
import { isUrl, tic, writeFileToFolder } from 'myst-cli-utils';
import type { GenericNode, GenericParent } from 'myst-common';
import { FRONTMATTER_ALIASES, PAGE_FRONTMATTER_KEYS } from 'myst-frontmatter';
import { outputImageUrl, writeIpynb } from 'myst-to-ipynb';
import type { IpynbOptions, ImageData } from 'myst-to-ipynb';
import { filterKeys } from 'simple-validators';
import { selectAll } from 'unist-util-select';
import { VFile } from 'vfile';
import { finalizeMdast } from '../../process/mdast.js';
import type { ISession } from '../../session/types.js';
import { logMessagesFromVFile } from '../../utils/logging.js';
import { transformImagesToDisk } from '../../transforms/images.js';
import { KNOWN_IMAGE_EXTENSIONS } from '../../utils/resolveExtension.js';
import type { ExportWithOutput, ExportFnOptions } from '../types.js';
import { cleanOutput } from '../utils/cleanOutput.js';
import { getFileContent } from '../utils/getFileContent.js';
import { getSourceFolder } from '../../transforms/links.js';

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
  const [{ mdast, frontmatter }] = await getFileContent(session, [article.file], {
    projectPath,
    imageExtensions: KNOWN_IMAGE_EXTENSIONS,
    extraLinkTransformers,
    preFrontmatters: [
      filterKeys(article, [...PAGE_FRONTMATTER_KEYS, ...Object.keys(FRONTMATTER_ALIASES)]),
    ],
    execute,
  });
  const imageWriteFolder = path.join(path.dirname(output), 'files');
  await finalizeMdast(session, mdast, frontmatter, article.file, {
    imageWriteFolder,
    imageAltOutputFolder: 'files/',
    imageExtensions: KNOWN_IMAGE_EXTENSIONS,
    simplifyFigures: false,
    useExistingImages: true,
  });
  const vfile = new VFile();
  vfile.path = output;
  // Build ipynb options from export config
  const ipynbOpts: IpynbOptions = {};
  // A project's header reaches every page; a page's own `header: ''` switches it off.
  const header = frontmatter.settings?.myst_to_ipynb?.header;
  if (header) ipynbOpts.header = header;
  if ((exportOptions as any).markdown === 'commonmark') {
    ipynbOpts.markdown = 'commonmark';
  }
  if ((exportOptions as any).images === 'attachment') {
    ipynbOpts.images = 'attachment';
    // Collect image data from the AST — read files and base64-encode
    ipynbOpts.imageData = await collectImageData(
      session,
      mdast,
      article.file,
      path.dirname(output),
    );
  } else {
    await copyLocalImages(session, mdast, article.file, imageWriteFolder);
  }
  const mdOut = writeIpynb(vfile, mdast as any, frontmatter, ipynbOpts);
  logMessagesFromVFile(session, mdOut);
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
 * Copy the page's local images into the export's `files/` folder, the folder the
 * images made from outputs are written to, and point the images at the copies.
 *
 * The notebook is written away from the page, so an image's path relative to the
 * page leads nowhere from the notebook. Remote images and `data:` URLs resolve
 * from anywhere, and an image already in the export folder needs no copy; both
 * are left as they are.
 */
export async function copyLocalImages(
  session: ISession,
  mdast: GenericParent,
  sourceFile: string,
  imageWriteFolder: string,
) {
  const exportFolder = path.dirname(imageWriteFolder);
  await transformImagesToDisk(session, mdast, sourceFile, imageWriteFolder, {
    altOutputFolder: 'files/',
    filter: (image) => {
      const url: string = image.urlSource || image.url;
      if (!url || isUrl(url) || url.startsWith('data:')) return false;
      const sourceFolder = getSourceFolder(url, sourceFile, session.sourcePath());
      // A missing image is kept, so that the copy reports it
      return (
        fs.existsSync(path.join(sourceFolder, url)) || !fs.existsSync(path.join(exportFolder, url))
      );
    },
  });
  // The Markdown writer writes a figure's `urlSource` rather than its `url`
  (selectAll('image', mdast) as GenericNode[]).forEach((image) => {
    if (image.urlSource) image.urlSource = image.url;
  });
}

/**
 * Collect base64-encoded image data from the mdast tree (Phase 1 of attachment embedding).
 *
 * Walks all image nodes via `selectAll('image', mdast)`, and the outputs of figures,
 * whose image `markdown: commonmark` writes as an image of its file. It resolves their
 * filesystem paths using `getSourceFolder` (handles both absolute `/_static/...`
 * and relative paths), reads the files, and base64-encodes them into a map.
 *
 * The returned `Record<url, ImageData>` is passed to `writeIpynb` as
 * `options.imageData`. Phase 2 (in `embedImagesAsAttachments`) then rewrites
 * the serialized markdown to use `attachment:` references.
 *
 * Remote URLs (http/https) and data URIs are skipped — only local files are embedded.
 *
 * URLs are resolved against the source file's folder first; if not found
 * there, against the export output folder — `finalizeMdast` rewrites
 * generated images (e.g. executed notebook outputs) to `files/...` web
 * paths under the output folder, so those only exist at the output side.
 */
export async function collectImageData(
  session: ISession,
  mdast: any,
  sourceFile: string,
  outputFolder: string,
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
            `Could not read image for attachment embedding: ${filePath} (${(err as NodeJS.ErrnoException).code})`,
          );
        }
      }
    }
    session.log.debug(
      `Image not found for attachment embedding: ${url} (tried: ${candidates.join(', ')})`,
    );
  });
  await Promise.all(tasks);

  return imageData;
}
