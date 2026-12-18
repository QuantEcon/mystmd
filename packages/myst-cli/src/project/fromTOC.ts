import fs from 'node:fs';
import { join, parse, resolve, sep, dirname, basename } from 'node:path';
import { RuleId } from 'myst-common';
import type { ISession } from '../session/types.js';
import type { JupyterBookChapter } from '../utils/toc.js';
import { readSphinxTOC, tocFile } from '../utils/toc.js';
import { VALID_FILE_EXTENSIONS, resolveExtension } from '../utils/resolveExtension.js';
import { fileInfo } from '../utils/fileInfo.js';
import { addWarningForFile } from '../utils/addWarningForFile.js';
import { nextLevel } from '../utils/nextLevel.js';
import { selectors } from '../store/index.js';

import type {
  PageLevels,
  LocalProjectFolder,
  LocalProjectPage,
  LocalProject,
  ExternalURL,
  PageSlugs,
  SlugOptions,
} from './types.js';
import type {
  TOC,
  Entry,
  ParentEntry,
  FileEntry,
  PatternEntry,
  URLEntry,
  FileParentEntry,
  URLParentEntry,
  BookSection,
} from 'myst-toc';
import { isFile, isPattern, isURL } from 'myst-toc';
import { globSync } from 'glob';
import { isDirectory } from 'myst-cli-utils';
import { formatCounter } from 'myst-transforms';
import type { CounterFormat } from 'myst-frontmatter';

type PartCounter = { count: number };

function formatPartTitle(
  index: number,
  rawTitle: string,
  format: CounterFormat,
  label: string,
): string {
  const formatted = formatCounter(index, format);
  const heading = label.replace('%s', formatted);
  return `${heading} — ${rawTitle}`;
}

/**
 * The level of the title-only entry for a `section: appendices` group: one
 * above the level its pages land at, so that the navigation and breadcrumb
 * hold the pages under it while the pages keep their own levels (which set
 * their heading offset, and so their numbering).
 *
 * Returns undefined when that level would not sit below the group's parent
 * entry (an appendices group inside a part, say); the group then shows no
 * title, as before.
 */
function appendicesHeadingLevel(
  level: PageLevels,
  parentLevel?: PageLevels,
): PageLevels | undefined {
  const pageLevel = level < 0 ? 0 : level;
  const headingLevel = (pageLevel - 1) as PageLevels;
  if (parentLevel !== undefined && headingLevel <= parentLevel) return undefined;
  return headingLevel;
}

export const DEFAULT_INDEX_FILENAMES = ['index', 'readme', 'main'];
const DEFAULT_INDEX_WITH_EXT = ['.md', '.ipynb', '.myst.json']
  .map((ext) => DEFAULT_INDEX_FILENAMES.map((file) => `${file}${ext}`))
  .flat();

type EntryWithoutPattern = (
  | FileEntry
  | URLEntry
  | FileParentEntry
  | URLParentEntry
  | ParentEntry
) & { implicit?: boolean };

export function comparePaths(a: string, b: string): number {
  const aDirName = dirname(a);
  const bDirName = dirname(b);
  // Same directory?
  if (aDirName === bDirName) {
    const aBaseName = basename(a);
    const bBaseName = basename(b);

    const aIsIndex = DEFAULT_INDEX_WITH_EXT.includes(aBaseName);
    const bIsIndex = DEFAULT_INDEX_WITH_EXT.includes(bBaseName);

    // Are both a and b index files, or neither?
    if (aIsIndex === bIsIndex) {
      return aBaseName.localeCompare(bBaseName, undefined, {
        numeric: true,
        ignorePunctuation: true,
      });
    }
    // Prefer index files
    else if (aIsIndex) {
      return -1;
    } else {
      return +1;
    }
  }
  // Otherwise, compare naively as strings
  else {
    return a.localeCompare(b, undefined, {
      numeric: true,
      ignorePunctuation: true,
    });
  }
}

/**
 * Traverse toc entries and return a list of files
 */
export function listExplicitFiles(entries: readonly Entry[], path: string): string[] {
  const files: string[] = [];
  entries.forEach((entry) => {
    if ((entry as FileEntry).file) {
      files.push(resolve(path, (entry as FileEntry).file));
    }
    if ((entry as ParentEntry).children) {
      files.push(...listExplicitFiles((entry as ParentEntry).children, path));
    }
  });
  return files;
}

/**
 * Resolve pattern entries in a toc in the same way as implicit project sorting
 *
 * This is a normalization function that should be run on the toc prior to computing pages.
 *
 * - Resolution of pattern matches implicit structure (alpha sorting, respecting numbering)
 * - However, implicitly ignored files (node_modules, _build, .*) are _not_ ignored
 * - Project `exclude` files are still respected
 * - Pages never show up twice even if they match multiple patterns
 */
export function patternsToFileEntries(
  session: ISession,
  entries: readonly Entry[],
  path: string,
  ignore: string[],
  file: string,
  opts?: Omit<Parameters<typeof globSync>[1], 'withFileTypes'>,
): EntryWithoutPattern[] {
  return entries
    .map((entry) => {
      if (isPattern(entry)) {
        const { pattern, sort, ...leftover } = entry as PatternEntry;
        // Glob matches, relative to `path`, ordered naturally
        let matches = globSync(pattern, { cwd: path, nodir: true, ...opts })
          // ignore contains resolved entries, so we need to search for item resolved
          .filter((item) => !ignore || !ignore.includes(resolve(path, item)))
          .sort(comparePaths);
        // Reverse order if descending sort is requested
        if (sort === 'descending') {
          matches = matches.reverse();
        }
        // Build file entries
        const newEntries = matches.map((item) => {
          return {
            file: item,
            implicit: true,
            ...leftover,
          };
        });
        if (newEntries.length === 0) {
          addWarningForFile(
            session,
            file,
            `Pattern from table of contents did not match any files: ${pattern}`,
            'error',
            {
              ruleId: RuleId.tocContentsExist,
            },
          );
        }
        ignore.push(...listExplicitFiles(newEntries, path));
        return newEntries;
      } else {
        const { children } = entry as ParentEntry;
        if (children) {
          const newChildren = patternsToFileEntries(session, children, path, ignore, file);
          return { ...entry, children: newChildren };
        } else {
          return entry;
        }
      }
    })
    .flat();
}

function pagesFromEntries(
  session: ISession,
  path: string,
  entries: EntryWithoutPattern[],
  pages: (LocalProjectFolder | LocalProjectPage | ExternalURL)[] = [],
  level: PageLevels = 1,
  pageSlugs: PageSlugs,
  opts?: SlugOptions,
  inheritedSection?: BookSection,
  partCounter: PartCounter = { count: 0 },
  parentLevel?: PageLevels,
): (LocalProjectFolder | LocalProjectPage)[] {
  const configFile = selectors.selectLocalConfigFile(session.store.getState(), path);
  const projectConfig = selectors.selectLocalProjectConfig(session.store.getState(), path);
  const numbering = projectConfig?.numbering;
  const bookMode = numbering?.book?.enabled === true;
  const partsFormat = (numbering?.parts?.format as CounterFormat | undefined) ?? 'Roman';
  const partsLabel = numbering?.parts?.label ?? 'Part %s';
  for (const entry of entries) {
    let entryLevel = level;
    // Set only for an appendices group with a heading: the heading's level,
    // and the level its children start at.
    let headingLevel: PageLevels | undefined;
    let childLevel: PageLevels | undefined;
    // Set for a group that emits no entry of its own.
    let isWrapper = false;
    // A subtree with `section:` tags its descendants; siblings without it
    // keep the inherited value (so a top-level "Appendices" subtree wraps
    // every descendant page even if intermediate parents omit `section:`).
    // `section: parts` is special: the parts tag belongs to the divider
    // itself, but descendants should inherit `section: chapters` (the
    // dp2 convention — a part wraps chapters by default).
    let childSection: BookSection | undefined;
    if (entry.section === 'parts') {
      childSection = 'chapters';
    } else {
      childSection = entry.section ?? inheritedSection;
    }
    if (isFile(entry)) {
      // Level must be "chapter" (0) or "section" (1-6) for files
      entryLevel = level < 0 ? 0 : level;
      const { file, ...leftover } = entry as FileEntry;
      const resolvedFile = resolveExtension(resolve(path, file), (message, errorLevel, note) => {
        addWarningForFile(session, configFile, message, errorLevel, {
          ruleId: RuleId.tocContentsExist,
          note,
        });
      });
      if (resolvedFile && fs.existsSync(resolvedFile) && !isDirectory(resolvedFile)) {
        const { slug } = fileInfo(resolvedFile, pageSlugs, { ...opts, session });
        pages.push({
          file: resolvedFile,
          level: entryLevel,
          slug,
          ...leftover,
          ...(childSection ? { section: childSection } : {}),
        });
      }
    } else if (isURL(entry)) {
      pages.push({
        url: entry.url,
        title: entry.title || entry.url,
        level: entryLevel,
        open_in_same_tab: entry.open_in_same_tab,
      });
    } else {
      // ParentEntry. Four cases:
      //  (a) section: 'parts' — structural divider. Emit a folder at
      //      part-level (-1) with a formatted title ("Part I — Title")
      //      and tag it section: 'parts'. Children bump to next level.
      //  (b) section: 'appendices' — emit a title-only folder one level
      //      above the group's pages (see appendicesHeadingLevel), so the
      //      sidebar and breadcrumb show the appendices as their own
      //      group rather than under the preceding part. The pages keep
      //      the level they would have had without it.
      //  (c) other section tags, and an appendices group with no room
      //      for a heading — logical wrapper. No folder emitted, no
      //      level bump. Without this, "Front matter" would behave like
      //      a part header.
      //  (d) no section tag — pre-existing folder behaviour (may be a
      //      conventional part at level -1).
      if (entry.section === 'appendices') {
        headingLevel = appendicesHeadingLevel(level, parentLevel);
      }
      if (entry.section === 'parts') {
        entryLevel = level < -1 ? -1 : level;
        partCounter.count += 1;
        const title = bookMode
          ? formatPartTitle(partCounter.count, entry.title, partsFormat, partsLabel)
          : entry.title;
        pages.push({
          level: entryLevel,
          title,
          section: 'parts',
        });
      } else if (headingLevel !== undefined) {
        pages.push({
          level: headingLevel,
          title: entry.title,
          section: 'appendices',
        });
        childLevel = nextLevel(headingLevel);
      } else if (entry.section) {
        // childSection is already entry.section (set above); fall through
        // to recurse with the same level.
        isWrapper = true;
      } else {
        // Parent Entry - may be a "part" with level -1
        entryLevel = level < -1 ? -1 : level;
        pages.push({
          level: entryLevel,
          title: entry.title,
        });
      }
    }

    // Do we have any children?
    const parentEntry = entry as Partial<ParentEntry>;
    if (parentEntry.children) {
      // A *logical* section-only ParentEntry (no `file:`) keeps its
      // children at the same level — that's the "logical wrapper" intent
      // for chapters/frontmatter/backmatter (and appendices with no room
      // for a heading).
      //
      // A `section: parts` ParentEntry is structural (a real divider with
      // children at next level), so it does NOT count as a logical wrapper.
      //
      // A section-tagged FileEntry with children is still a structural
      // parent, so its children move to the next level (e.g. ch1.md's
      // sub-page becomes heading_2).
      //
      // An appendices group with a heading has set childLevel: one level
      // below its heading.
      const entrySection = (entry as { section?: BookSection }).section;
      const isLogicalSectionGroup = !isFile(entry) && entrySection && entrySection !== 'parts';
      pagesFromEntries(
        session,
        path,
        parentEntry.children as EntryWithoutPattern[],
        pages,
        childLevel ?? (isLogicalSectionGroup ? entryLevel : nextLevel(entryLevel)),
        pageSlugs,
        opts,
        childSection,
        partCounter,
        // The closest entry above the children in the page list: this
        // entry, or for a wrapper, the entry above it.
        isWrapper ? parentLevel : (headingLevel ?? entryLevel),
      );
    }
  }
  return pages;
}

/**
 * Get a list of ignored files, including configs and project.exclude entries
 */
export function getIgnoreFiles(session: ISession, path: string) {
  const rootConfigYamls = session.configFiles.map((file) => join(path, file));
  const projectConfig = selectors.selectLocalProjectConfig(session.store.getState(), path);
  const excludePatterns = projectConfig?.exclude ?? [];
  const excludeFiles = excludePatterns
    .map((pattern) => {
      const matches = globSync(pattern, { cwd: path, absolute: true });
      return matches.map((match) => match.split('/').join(sep));
    })
    .flat();
  return [...rootConfigYamls, ...excludeFiles];
}

/**
 * Build project structure from a MyST TOC
 *
 * Starting level may be provided; by default this is 1. Numbers up to
 * 6 may be provided for pages to start at a lower level. Level may
 * also be -1 or 0. In these cases, the first "part" level will be -1
 * and the first "chapter" level will be 0; However, "sections"
 * will never be level < 1.
 */
export function projectFromTOC(
  session: ISession,
  path: string,
  toc: Readonly<TOC>,
  level: PageLevels = 1,
  file?: string,
  opts?: SlugOptions,
): Omit<LocalProject, 'bibliography'> {
  const pageSlugs: PageSlugs = {};
  const ignoreFiles = [...getIgnoreFiles(session, path), ...listExplicitFiles(toc, path)];
  const warnFile =
    file ??
    selectors.selectLocalConfigFile(session.store.getState(), path) ??
    join(path, session.configFiles[0]);
  const tocWithoutPatterns = patternsToFileEntries(session, toc, path, ignoreFiles, warnFile);
  const [root, ...entries] = tocWithoutPatterns;
  if (!root) {
    throw new Error('Project TOC must have at least one item');
  }
  // TODO: Relax project structure so these index file constraints may be lifted
  if (!isFile(root)) {
    throw new Error(`First TOC item must be a file`);
  }
  if ((root as ParentEntry).children?.length) {
    throw new Error(`First TOC item cannot have children`);
  }
  const indexFile = resolveExtension(resolve(path, root.file), (message, errorLevel, note) => {
    addWarningForFile(session, warnFile, message, errorLevel, {
      ruleId: RuleId.tocContentsExist,
      note,
    });
  });
  if (!indexFile) {
    throw Error(`Could not resolve project index file: ${root.file}`);
  }
  if (opts?.urlFolders && !opts.projectPath) opts.projectPath = path;

  // Ensure that the index page always has `index` as its slug!
  const slug = 'index';
  pageSlugs[slug] = 1;

  // If the TOC declares any `section: 'parts'` subtree, start at level=-1
  // so parts land at -1, chapters at 0 (page H1 → heading_1), and inner
  // sections follow naturally. Without this, a parts divider at level=1
  // would push chapter pages to level=2 and their H1 would render as
  // heading_2 (e.g. "0.1") instead of heading_1 ("1").
  const tocLevel: PageLevels = hasPartsSubtree(entries) ? -1 : level;

  const pages: (LocalProjectFolder | LocalProjectPage)[] = [];
  pagesFromEntries(session, path, entries, pages, tocLevel, pageSlugs, opts);
  return { path: path || '.', file: indexFile, index: slug, pages };
}

/**
 * Walk the TOC for any entry that will actually emit a part divider.
 * Must match the predicate in `pagesFromEntries` — `section: parts` only
 * fires on a non-file, non-url ParentEntry. A FileEntry/URLEntry with
 * `section: parts` is malformed and silently treated as a regular page
 * (its `section` is downgraded to `'chapters'` by the parts→chapters
 * child-default rule), so it must NOT trigger the level shift.
 */
function hasPartsSubtree(entries: EntryWithoutPattern[]): boolean {
  for (const entry of entries) {
    const isParentEntry = !isFile(entry) && !isURL(entry);
    if (isParentEntry && (entry as { section?: BookSection }).section === 'parts') {
      return true;
    }
    const parent = entry as Partial<ParentEntry>;
    if (parent.children && hasPartsSubtree(parent.children as EntryWithoutPattern[])) {
      return true;
    }
  }
  return false;
}

function pagesFromSphinxChapters(
  session: ISession,
  path: string,
  chapters: JupyterBookChapter[],
  pages: (LocalProjectFolder | LocalProjectPage)[] = [],
  level: PageLevels = 1,
  pageSlugs: PageSlugs,
  opts?: SlugOptions,
): (LocalProjectFolder | LocalProjectPage)[] {
  const filename = tocFile(path);
  const { dir } = parse(filename);
  chapters.forEach((chapter) => {
    // TODO: support globs and urls
    const file = chapter.file ? resolveExtension(join(dir, chapter.file)) : undefined;
    if (file) {
      const { slug } = fileInfo(file, pageSlugs, { ...opts, session });
      pages.push({ file, level, slug });
    }
    if (!file && chapter.file) {
      addWarningForFile(
        session,
        tocFile(path),
        `Referenced file not found: ${chapter.file}`,
        'error',
        { ruleId: RuleId.tocContentsExist },
      );
    }
    if (!file && chapter.title) {
      pages.push({ level, title: chapter.title });
    }
    if (chapter.sections) {
      pagesFromSphinxChapters(
        session,
        path,
        chapter.sections,
        pages,
        nextLevel(level),
        pageSlugs,
        opts,
      );
    }
  });
  return pages;
}

/**
 * Build project structure from jupyterbook '_toc.yml' file on a path
 *
 * Starting level may be provided; by default this is 1. Numbers up to
 * 6 may be provided for pages to start at a lower level. Level may
 * also be -1 or 0. In these cases, the first "part" level will be -1
 * and the first "chapter" level will be 0; However, "sections"
 * will never be level < 1.
 */
export function projectFromSphinxTOC(
  session: ISession,
  path: string,
  level: PageLevels = 1,
  opts?: SlugOptions,
): Omit<LocalProject, 'bibliography'> {
  const filename = tocFile(path);
  if (!fs.existsSync(filename)) {
    throw new Error(`Could not find TOC "${filename}". Please create a '_toc.yml'.`);
  }
  const { dir, base } = parse(filename);
  const toc = readSphinxTOC(session.log, { filename: base, path: dir });

  const pageSlugs: PageSlugs = {};
  const indexFile = resolveExtension(join(dir, toc.root));
  if (!indexFile) {
    throw Error(
      `The table of contents defined in "${tocFile(path)}" could not find file "${
        toc.root
      }" defined as the "root:" page. Please ensure that one of these files is defined:\n- ${VALID_FILE_EXTENSIONS.map(
        (ext) => join(dir, `${toc.root}${ext}`),
      ).join('\n- ')}\n`,
    );
  }
  if (opts?.urlFolders && !opts.projectPath) opts.projectPath = path;
  const { slug } = fileInfo(indexFile, pageSlugs, { ...opts, session });
  const pages: (LocalProjectFolder | LocalProjectPage)[] = [];
  if (toc.sections) {
    // Do not allow sections to have level < 1
    if (level < 1) level = 1;
    pagesFromSphinxChapters(session, path, toc.sections, pages, level, pageSlugs, opts);
  } else if (toc.chapters) {
    // Do not allow chapters to have level < 0
    if (level < 0) level = 0;
    pagesFromSphinxChapters(session, path, toc.chapters, pages, level, pageSlugs, opts);
  } else if (toc.parts) {
    // Do not allow parts to have level < -1
    if (level < -1) level = -1;
    toc.parts.forEach((part, index) => {
      if (part.caption) {
        pages.push({ title: part.caption || `Part ${index + 1}`, level });
      }
      if (part.chapters) {
        pagesFromSphinxChapters(
          session,
          path,
          part.chapters,
          pages,
          nextLevel(level),
          pageSlugs,
          opts,
        );
      }
    });
  }
  return { path: dir || '.', file: indexFile, index: slug, pages };
}

/**
 * Return only project pages/folders from a TOC
 *
 * The root file is converted into just another top-level page.
 */
export function pagesFromTOC(
  session: ISession,
  path: string,
  toc: TOC,
  level: PageLevels,
  opts?: SlugOptions,
): (LocalProjectFolder | LocalProjectPage)[] {
  const { file, index, pages } = projectFromTOC(
    session,
    path,
    toc,
    nextLevel(level),
    undefined,
    opts,
  );
  pages.unshift({ file, slug: index, level });
  return pages;
}

/**
 * Return only project pages/folders from a '_toc.yml' file
 *
 * The root file is converted into just another top-level page.
 */
export function pagesFromSphinxTOC(
  session: ISession,
  path: string,
  level: PageLevels,
  opts?: SlugOptions,
): (LocalProjectFolder | LocalProjectPage)[] {
  const { file, index, pages } = projectFromSphinxTOC(session, path, nextLevel(level), opts);
  pages.unshift({ file, slug: index, level });
  return pages;
}
