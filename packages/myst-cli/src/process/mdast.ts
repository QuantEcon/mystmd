import path from 'node:path';
import { tic } from 'myst-cli-utils';
import type { GenericNode, GenericParent, PluginUtils, References } from 'myst-common';
import { fileError, fileWarn, RuleId, slugToUrl } from 'myst-common';
import type { PageFrontmatter } from 'myst-frontmatter';
import { SourceFileKind } from 'myst-spec-ext';
import type { LinkTransformer, ReferenceState } from 'myst-transforms';
import {
  basicTransformationsPlugin,
  htmlPlugin,
  footnotesPlugin,
  MultiPageReferenceResolver,
  resolveLinksAndCitationsTransform,
  resolveReferencesTransform,
  mathPlugin,
  renderRowNumberedMathTransform,
  codePlugin,
  keysTransform,
  linksTransform,
  MystTransformer,
  SphinxTransformer,
  WikiTransformer,
  GithubTransformer,
  RRIDTransformer,
  RORTransformer,
  DOITransformer,
  glossaryPlugin,
  abbreviationPlugin,
  reconstructHtmlPlugin,
  inlineMathSimplificationPlugin,
  checkLinkTextTransform,
  indexIdentifierPlugin,
  buildTocTransform,
} from 'myst-transforms';
import { unified } from 'unified';
import { select, selectAll } from 'unist-util-select';
import { VFile } from 'vfile';
import { processPageFrontmatter, updateFileInfoFromFrontmatter } from '../frontmatter.js';
import { selectors } from '../store/index.js';
import type { ISession } from '../session/types.js';
import { castSession } from '../session/cache.js';
import type { RendererData } from '../transforms/types.js';

import {
  checkLinksTransform,
  embedTransform,
  importMdastFromJson,
  includeFilesTransform,
  liftCodeMetadataToBlock,
  loadCodeCellSources,
  transformCitations,
  transformImageFormats,
  transformLinkedDOIs,
  transformLinkedRORs,
  transformOutputsToCache,
  transformRenderInlineExpressions,
  transformThumbnail,
  StaticFileTransformer,
  propagateBlockDataToCode,
  transformBanner,
  reduceOutputs,
  transformPlaceholderImages,
  transformDeleteBase64UrlSource,
  transformWebp,
  transformOutputsToFile,
  transformImagesToEmbed,
  transformImagesWithoutExt,
  transformImagesToDisk,
  transformFilterOutputStreams,
  transformLiftCodeBlocksInJupytext,
  transformMystXRefs,
  transformWidgetStaticAssetsToDisk,
} from '../transforms/index.js';
import type { ImageExtensions } from '../utils/resolveExtension.js';
import { logMessagesFromVFile } from '../utils/logging.js';
import { combineCitationRenderers } from './citations.js';
import { bibFilesInDir, selectFile } from './file.js';
import { parseMyst } from './myst.js';
import {
  kernelExecutionTransform,
  LocalDiskCache,
  LegacyExecutionCache,
  NotebookExecutionCache,
  TieredExecutionCache,
} from 'myst-execute';
import type { IOutput } from '@jupyterlab/nbformat';
import type { BookSection } from 'myst-toc';
import { rawDirectiveTransform } from '../transforms/raw.js';
import { addEditUrl } from '../utils/addEditUrl.js';
import {
  indexFrontmatterFromProject,
  manifestPagesFromProject,
  manifestTitleFromProject,
} from '../build/utils/projectManifest.js';

const LINKS_SELECTOR = 'link,card,linkBlock';

const pluginUtils: PluginUtils = {
  // unist-util-select@5 returns `undefined` when nothing matches; plugins expect `null`
  select: (selector, tree) => (select(selector, tree) as GenericNode | undefined) ?? null,
  selectAll,
};

export type TransformFn = (
  session: ISession,
  opts: Parameters<typeof transformMdast>[1],
) => Promise<void>;

/**
 * Per-section defaults injected into page frontmatter when
 * `numbering.book.enabled === true` and the page carries a `section:` tag
 * from the TOC (§3.5(3)).
 *
 * Each entry seeds `heading_1` with sensible defaults that the author can
 * override at any layer above (page frontmatter, project numbering).
 * Defaults are applied with `??=`-style precedence — never clobbering an
 * explicit setting.
 */
export function injectBookSectionDefaults(
  frontmatter: PageFrontmatter,
  section?: BookSection,
  firstInSection?: boolean,
) {
  if (!section) return;
  if (!frontmatter.numbering?.book?.enabled) return;
  const numbering = frontmatter.numbering;
  // All mutations live inside the switch so any unhandled `BookSection`
  // value (currently only `parts`, which is divider-only) is a clean
  // no-op past the gate checks — no spurious empty `{}` objects
  // injected into the page's resolved frontmatter.
  //
  // #25: the chapter-prefix machinery in `enumerate.ts` only composes
  // when the *whole chain* `title → heading_1 → … → heading_6` is
  // enabled. The page's H1 (e.g. `# Introduction` produced by pandoc
  // from `\chapter{Introduction}`) is absorbed as the page title; it
  // has to be numbered (via `title.enabled`) for `this.enumerator` to
  // carry the chapter prefix into figures, theorems, and `##`–`######`
  // headings within the page. Seeding the chain on chapter / appendix
  // pages means authors no longer need a project-level
  // `title.enabled: true` / `heading_2.enabled: true` workaround. The
  // frontmatter / backmatter branch seeds `false` for the same chain
  // so preface / back-matter pages stay unnumbered in the common case.
  //
  // The chain covers all six HTML heading depths because mystmd's
  // numbering schema caps at `heading_6` (myst-frontmatter
  // numbering/types.ts) — wiring 1–6 is exhaustive, not arbitrary.
  //
  // All assignments use `??=` per §3.5(g): section defaults are layer 3
  // (page > project > section > built-in). A project that explicitly
  // enables those depths still wins — by design.
  switch (section) {
    case 'chapters':
    case 'appendices': {
      numbering.heading_1 ??= {};
      numbering.title ??= {};
      numbering.heading_2 ??= {};
      numbering.heading_3 ??= {};
      numbering.heading_4 ??= {};
      numbering.heading_5 ??= {};
      numbering.heading_6 ??= {};
      const h1 = numbering.heading_1;
      // `firstInSection` resets the heading_1 counter at section
      // transitions (chapters → appendices) so the first appendix
      // renders "A" rather than continuing the chapter sequence.
      if (firstInSection && h1.start == null) h1.start = 1;
      // Author-supplied per-section config (e.g.
      // `numbering.chapters.label` or `numbering.appendices.format`)
      // sits between explicit page frontmatter and the hardcoded
      // defaults.
      const sectionConfig: { label?: string; format?: string; enabled?: boolean } | undefined =
        numbering[section];
      if (sectionConfig) {
        h1.label ??= sectionConfig.label;
        h1.format ??= sectionConfig.format as typeof h1.format;
        h1.enabled ??= sectionConfig.enabled;
      }
      h1.enabled ??= true;
      if (section === 'chapters') {
        h1.label ??= 'Chapter %s';
        // arabic is the default — no need to set `format`.
      } else {
        h1.format ??= 'Alph';
        h1.label ??= 'Appendix %s';
      }
      numbering.title.enabled ??= true;
      numbering.heading_2.enabled ??= true;
      numbering.heading_3.enabled ??= true;
      numbering.heading_4.enabled ??= true;
      numbering.heading_5.enabled ??= true;
      numbering.heading_6.enabled ??= true;
      break;
    }
    case 'frontmatter':
    case 'backmatter': {
      numbering.heading_1 ??= {};
      numbering.title ??= {};
      numbering.heading_2 ??= {};
      numbering.heading_3 ??= {};
      numbering.heading_4 ??= {};
      numbering.heading_5 ??= {};
      numbering.heading_6 ??= {};
      // Skip-semantic: do not advance the title counter (§3.4(1)).
      // `??=` per §3.5(g) precedence — a page or project that
      // explicitly enables one of these still wins.
      numbering.heading_1.enabled ??= false;
      numbering.title.enabled ??= false;
      numbering.heading_2.enabled ??= false;
      numbering.heading_3.enabled ??= false;
      numbering.heading_4.enabled ??= false;
      numbering.heading_5.enabled ??= false;
      numbering.heading_6.enabled ??= false;
      break;
    }
    // `parts` falls through: divider-only section, no page-level
    // numbering seeding needed.
  }
}

/** Set the title numbering offset if it is not set. */
export function setTitleOffset(frontmatter: PageFrontmatter, offset: number) {
  if (frontmatter.numbering?.title?.offset != null) return;
  frontmatter.numbering = {
    ...frontmatter.numbering,
    title: { ...frontmatter.numbering?.title, offset },
  };
}

export async function transformMdast(
  session: ISession,
  opts: {
    file: string;
    projectPath?: string;
    projectSlug?: string;
    pageSlug?: string;
    imageExtensions?: ImageExtensions[];
    watchMode?: boolean;
    execute?: boolean;
    extraTransforms?: TransformFn[];
    minifyMaxCharacters?: number;
    index?: string;
    titleDepth?: number;
    offset?: number;
    /** Book section the page belongs to — set by the TOC walker. */
    section?: BookSection;
    /** True when this page is the first one in its book section. */
    firstInSection?: boolean;
  },
) {
  const {
    file,
    projectPath,
    pageSlug,
    projectSlug,
    imageExtensions,
    extraTransforms,
    watchMode = false,
    minifyMaxCharacters,
    index,
    titleDepth, // Related to title set in markdown, rather than frontmatter
    offset, // Related to multi-page nesting
    section,
    firstInSection,
    execute,
  } = opts;
  const toc = tic();
  const { store, log } = session;
  const cache = castSession(session);
  if (!cache.$getMdast(file)) return;
  const {
    mdast: mdastPre,
    kind,
    frontmatter: preFrontmatter,
    location,
    identifiers,
    widgets,
  } = cache.$getMdast(file)?.pre ?? {};
  if (!mdastPre || !kind || !location) throw new Error(`Expected mdast to be parsed for ${file}`);
  log.debug(`Processing "${file}"`);
  const vfile = new VFile(); // Collect errors on this file
  vfile.path = file;
  const mdast = structuredClone(mdastPre);
  const frontmatter = processPageFrontmatter(
    session,
    preFrontmatter ?? {},
    {
      property: 'frontmatter',
      file,
      messages: {},
      errorLogFn: (message: string) => {
        fileError(vfile, message, { ruleId: RuleId.validPageFrontmatter });
      },
      warningLogFn: (message: string) => {
        fileWarn(vfile, message, { ruleId: RuleId.validPageFrontmatter });
      },
    },
    projectPath,
  );
  if (offset) setTitleOffset(frontmatter, offset);
  injectBookSectionDefaults(frontmatter, section, firstInSection);
  await addEditUrl(session, frontmatter, file);
  const references: References = {
    cite: { order: [], data: {} },
  };
  // Import additional content from mdast or other files
  importMdastFromJson(session, file, mdast);
  await includeFilesTransform(session, file, mdast, frontmatter, vfile);
  // Before the cell metadata is lifted and the cells execute
  loadCodeCellSources(session, file, mdast, vfile);
  rawDirectiveTransform(mdast, vfile);
  // This needs to come before basic transformations since it may add labels to blocks
  liftCodeMetadataToBlock(session, vfile, mdast);

  if (execute && !frontmatter.execute?.skip) {
    const cachePath = path.join(session.buildPath(), 'execute');
    const fileName = path.basename(file);
    session.log.debug(`⏳ Waiting for execution slot: ${fileName}`);
    await session.executionSemaphore.runExclusive(async () => {
      session.log.debug(`▶️  Executing: ${fileName}`);
      await kernelExecutionTransform(mdast, vfile, {
        basePath: session.sourcePath(),
        cache: new TieredExecutionCache(
          new NotebookExecutionCache(new LocalDiskCache(cachePath, '.ipynb')),
          new LegacyExecutionCache(cachePath),
        ),
        sessionFactory: () => session.jupyterSessionManager(),
        frontmatter: frontmatter,
        ignoreCache: false,
        errorIsFatal: false,
        log: session.log,
      });
      session.log.debug(`✅ Completed execution: ${fileName}`);
    });
  }

  const pipe = unified()
    .use(reconstructHtmlPlugin) // We need to group and link the HTML first
    .use(htmlPlugin) // Some of the HTML plugins need to operate on the transformed html, e.g. figure caption transforms
    .use(basicTransformationsPlugin, {
      parser: (content: string) => parseMyst(session, content, file),
      firstDepth: (titleDepth ?? 1) + (frontmatter.content_includes_title ? 0 : 1),
    })
    .use(inlineMathSimplificationPlugin, { replaceSymbol: false, replaceNumber: false })
    .use(mathPlugin, { macros: frontmatter.math });
  // Load custom transform plugins
  session.plugins?.transforms.forEach((t) => {
    if (t.stage !== 'document') return;
    pipe.use(t.plugin, undefined, pluginUtils);
  });

  pipe
    .use(glossaryPlugin) // This should be before the enumerate plugins
    .use(abbreviationPlugin, { abbreviations: frontmatter.abbreviations })
    .use(indexIdentifierPlugin);

  await pipe.run(mdast, vfile);

  // This needs to come after basic transformations since meta tags are added there
  propagateBlockDataToCode(session, vfile, mdast);

  // Initialize citation renderers for this (non-bib) file
  cache.$citationRenderers[file] = await transformLinkedDOIs(
    session,
    vfile,
    mdast,
    cache.$doiRenderers,
    file,
    { inferDoisFromUrls: frontmatter.settings?.infer_dois_from_urls },
  );
  const rendererFiles = [file];
  if (projectPath) {
    rendererFiles.unshift(projectPath);
  } else {
    const localFiles = (await bibFilesInDir(session, path.dirname(file))) || [];
    rendererFiles.push(...localFiles);
  }
  // Combine file-specific citation renderers with project renderers from bib files
  const fileCitationRenderer = combineCitationRenderers(cache, ...rendererFiles);

  transformRenderInlineExpressions(mdast, vfile);
  await transformOutputsToCache(session, mdast, kind, { minifyMaxCharacters });
  transformFilterOutputStreams(mdast, vfile, frontmatter.settings);
  transformCitations(session, file, mdast, fileCitationRenderer, references);
  await unified()
    .use(codePlugin, { lang: frontmatter?.kernelspec?.language })
    .use(footnotesPlugin) // Needs to happen near the end
    .run(mdast, vfile);
  transformImagesToEmbed(mdast);
  transformImagesWithoutExt(session, mdast, file, { imageExtensions });
  const isJupytext = frontmatter.kernelspec || frontmatter.jupytext;
  if (isJupytext) transformLiftCodeBlocksInJupytext(mdast);
  const sha256 = selectors.selectFileInfo(store.getState(), file).sha256 as string;
  const useSlug = pageSlug !== index;
  let url: string | undefined;
  let dataUrl: string | undefined;
  if (pageSlug && projectSlug) {
    url = `/${projectSlug}/${useSlug ? pageSlug : ''}`;
    dataUrl = `/${projectSlug}/${pageSlug}.json`;
  } else if (pageSlug) {
    url = `/${useSlug ? pageSlug : ''}`;
    dataUrl = `/${pageSlug}.json`;
  }
  url = slugToUrl(url);
  updateFileInfoFromFrontmatter(session, file, frontmatter, url, dataUrl);
  const data: RendererData = {
    kind: isJupytext ? SourceFileKind.Notebook : kind,
    file,
    location,
    sha256,
    slug: pageSlug,
    dependencies: [],
    frontmatter,
    mdast,
    references,
    identifiers,
    widgets,
  } as any;
  const cachedMdast = cache.$getMdast(file);
  if (cachedMdast) cachedMdast.post = data;
  if (extraTransforms) {
    await Promise.all(
      extraTransforms.map(async (transform) => {
        await transform(session, opts);
      }),
    );
  }
  logMessagesFromVFile(session, vfile);
  if (!watchMode) log.info(toc(`📖 Built ${file} in %s.`));
}

export async function postProcessMdast(
  session: ISession,
  {
    file,
    checkLinks,
    pageReferenceStates,
    extraLinkTransformers,
    site,
    minifyMaxCharacters,
  }: {
    file: string;
    checkLinks?: boolean;
    pageReferenceStates: ReferenceState[];
    extraLinkTransformers?: LinkTransformer[];
    site?: boolean;
    /** As for transformMdast, for the outputs an embed brings onto the page */
    minifyMaxCharacters?: number;
  },
) {
  const toc = tic();
  const { log } = session;
  const cache = castSession(session);
  const mdastPost = selectFile(session, file);
  if (!mdastPost) return;
  const vfile = new VFile(); // Collect errors on this file
  vfile.path = file;
  const { mdast, dependencies, frontmatter } = mdastPost;
  const state = new MultiPageReferenceResolver(pageReferenceStates, file, vfile);
  const externalReferences = Object.values(cache.$externalReferences);
  const storeState = session.store.getState();
  const projectPath = selectors.selectCurrentProjectPath(storeState);
  const siteConfig = selectors.selectCurrentSiteConfig(storeState);
  const projectSlug = siteConfig?.projects?.find((proj) => proj.path === projectPath)?.slug;
  // Building the project pages is expensive, so only do it if this page has a toc
  if (site && select('toc', mdast)) {
    buildTocTransform(
      mdast,
      vfile,
      projectPath
        ? [
            {
              title: manifestTitleFromProject(session, projectPath),
              level: 1,
              slug: '',
              enumerator: indexFrontmatterFromProject(session, projectPath).enumerator,
            },
            ...(await manifestPagesFromProject(session, projectPath)),
          ]
        : undefined,
      projectSlug,
      mdastPost.slug,
    );
  }
  // NOTE: This is doing things in place, we should potentially make this a different state?
  const transformers = [
    ...(extraLinkTransformers || []),
    new WikiTransformer(),
    new GithubTransformer(),
    new RRIDTransformer(),
    new RORTransformer(),
    new DOITransformer({ inferDoisFromUrls: frontmatter.settings?.infer_dois_from_urls }), // This also is picked up in the next transform
    new MystTransformer(externalReferences),
    new SphinxTransformer(externalReferences),
    new StaticFileTransformer(session, file), // Links static files and internally linked files
  ];
  resolveLinksAndCitationsTransform(mdast, { state, transformers });
  linksTransform(mdast, vfile, {
    transformers,
    selector: LINKS_SELECTOR,
  });
  await transformLinkedRORs(session, vfile, mdast, file);
  resolveReferencesTransform(mdast, vfile, { state, transformers });
  await transformMystXRefs(session, vfile, mdast, frontmatter);
  await embedTransform(session, mdast, file, dependencies, state, { minifyMaxCharacters });
  // Re-render row-numbered math (align/gather) now that enumeration has
  // assigned per-row enumerators; the numbers render as per-row \tag{...}s
  renderRowNumberedMathTransform(mdast, vfile, { macros: frontmatter.math });
  const pipe = unified();
  session.plugins?.transforms.forEach((t) => {
    if (t.stage !== 'project') return;
    pipe.use(t.plugin, undefined, pluginUtils);
  });
  await pipe.run(mdast, vfile);

  // Ensure there are keys on every node after post processing
  keysTransform(mdast);
  checkLinkTextTransform(mdast, externalReferences, vfile);
  logMessagesFromVFile(session, vfile);
  log.debug(toc(`Transformed mdast cross references and links for "${file}" in %s`));
  if (checkLinks) await checkLinksTransform(session, file, mdast);
}

export async function finalizeMdast(
  session: ISession,
  mdast: GenericParent,
  frontmatter: PageFrontmatter,
  file: string,
  {
    imageWriteFolder,
    useExistingImages,
    imageAltOutputFolder,
    imageExtensions,
    optimizeWebp,
    simplifyFigures,
    processThumbnail,
    maxSizeWebp,
  }: {
    imageWriteFolder: string;
    useExistingImages?: boolean;
    imageAltOutputFolder?: string;
    imageExtensions?: ImageExtensions[];
    optimizeWebp?: boolean;
    simplifyFigures?: boolean;
    processThumbnail?: boolean;
    maxSizeWebp?: number;
  },
) {
  const vfile = new VFile(); // Collect errors on this file
  vfile.path = file;
  if (simplifyFigures) {
    // Transform output nodes to images / text
    reduceOutputs(session, mdast, file, imageWriteFolder, {
      altOutputFolder: simplifyFigures ? undefined : imageAltOutputFolder,
    });
  }
  transformOutputsToFile(session, mdast, imageWriteFolder, {
    altOutputFolder: simplifyFigures ? undefined : imageAltOutputFolder,
    vfile,
  });
  if (!useExistingImages) {
    await transformWidgetStaticAssetsToDisk(
      session,
      mdast,
      file,
      imageWriteFolder,
      simplifyFigures ? imageWriteFolder : (imageAltOutputFolder ?? imageWriteFolder),
    );
    await transformImagesToDisk(session, mdast, file, imageWriteFolder, {
      altOutputFolder: imageAltOutputFolder,
      imageExtensions,
    });
    // Must happen after transformImages
    await transformImageFormats(session, mdast, file, imageWriteFolder, {
      altOutputFolder: imageAltOutputFolder,
      imageExtensions,
    });
    if (optimizeWebp) {
      await transformWebp(session, { file, imageWriteFolder, maxSizeWebp });
    }
    if (processThumbnail) {
      // Note, the thumbnail transform must be **after** images, as it may read the images
      await transformThumbnail(session, mdast, file, frontmatter, imageWriteFolder, {
        altOutputFolder: imageAltOutputFolder,
        webp: optimizeWebp,
        maxSizeWebp,
      });
      await transformBanner(session, file, frontmatter, imageWriteFolder, {
        altOutputFolder: imageAltOutputFolder,
        webp: optimizeWebp,
        maxSizeWebp,
      });
    }
  }
  await transformDeleteBase64UrlSource(mdast);
  if (simplifyFigures) {
    // This must happen after embedded content is resolved so all children are present on figures
    transformPlaceholderImages(mdast, { imageExtensions });
  }
  const cache = castSession(session);
  const postData = cache.$getMdast(file)?.post;
  if (postData) {
    postData.frontmatter = frontmatter;
    postData.mdast = mdast;
    // TODO out-of-band widgets?
    postData.widgets = cache.$getMdast(file)?.pre.widgets;
    updateFileInfoFromFrontmatter(session, file, frontmatter);
  }
  logMessagesFromVFile(session, vfile);
}
