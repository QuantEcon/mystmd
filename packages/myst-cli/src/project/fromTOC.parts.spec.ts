import { describe, expect, it, beforeEach, vi } from 'vitest';
import memfs from 'memfs';
import { basename, resolve } from 'node:path';
import { Session } from '../session';
import { projectFromTOC } from './fromTOC';
import { computeSectionMetadata } from '../process/site.js';
import { config } from '../store/index.js';
import type { LocalProjectFolder, LocalProjectPage } from './types.js';

vi.mock('fs', () => ({ ['default']: memfs.fs }));

beforeEach(() => memfs.vol.reset());

const session = new Session();

/**
 * Prime the project config in the store. `projectFromTOC` reads
 * `numbering.parts.{format,label}` and `numbering.book.enabled` via
 * `selectors.selectLocalProjectConfig`.
 */
function primeProjectConfig(path: string, projectConfig: Record<string, unknown>) {
  session.store.dispatch(
    config.actions.receiveProjectConfig({ path: resolve(path), ...projectConfig } as any),
  );
}

/**
 * Helpers — strip absolute paths from page outputs so assertions stay
 * portable (memfs gives us absolute paths via `path.resolve`). Use
 * `path.basename` so the split handles platform-native separators
 * (forward slash on POSIX, backslash on Windows).
 */
function simplifyPages(pages: (LocalProjectFolder | LocalProjectPage)[]) {
  return pages.map((p) => {
    if ('file' in p) {
      return { ...p, file: basename(p.file) };
    }
    return p;
  });
}

describe('projectFromTOC: section parts', () => {
  it('emits a part divider folder with Roman label when book mode is on', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'ch2.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }, { file: 'ch2' }],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { file: 'ch2.md', slug: 'ch2', level: 0, section: 'chapters' },
    ]);
  });

  it('chapter counter continues across part boundaries', () => {
    memfs.vol.fromJSON({
      'index.md': '',
      'ch1.md': '',
      'ch2.md': '',
      'ch3.md': '',
      'ch4.md': '',
    });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }, { file: 'ch2' }],
      },
      {
        title: 'Applications',
        section: 'parts',
        children: [{ file: 'ch3' }, { file: 'ch4' }],
      },
    ]);
    // Roman part counter increments I → II; chapter section unchanged.
    // (heading_1 counter continuity is verified end-to-end in the demo.)
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { file: 'ch2.md', slug: 'ch2', level: 0, section: 'chapters' },
      { level: -1, section: 'parts', title: 'Part II — Applications' },
      { file: 'ch3.md', slug: 'ch3', level: 0, section: 'chapters' },
      { file: 'ch4.md', slug: 'ch4', level: 0, section: 'chapters' },
    ]);
  });

  it('parts coexist with appendices (heading above the appendix pages)', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }],
      },
      {
        title: 'Appendices',
        section: 'appendices',
        children: [{ file: 'app-a' }],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      // A title-only entry at part level, so the appendix is not listed
      // under Part I; the page stays at chapter level (#67).
      { level: -1, section: 'appendices', title: 'Appendices' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
    ]);
  });

  // The shape of book-dp2's table of contents (#67): front matter and a
  // prelude as logical groups, two parts, appendices, then a back matter
  // group with no `section:`.
  const bookToc = [
    { file: 'index' },
    { title: 'Front Matter', section: 'frontmatter' as const, children: [{ file: 'preface' }] },
    { title: 'Prelude', section: 'chapters' as const, children: [{ file: 'ch0' }] },
    { title: 'Theory', section: 'parts' as const, children: [{ file: 'ch1' }, { file: 'ch2' }] },
    { title: 'Applications', section: 'parts' as const, children: [{ file: 'ch3' }] },
    {
      title: 'Appendices',
      section: 'appendices' as const,
      children: [{ file: 'app-a' }, { file: 'app-b' }],
    },
    { title: 'Back Matter', children: [{ file: 'license' }] },
  ];
  const bookFiles = {
    'index.md': '',
    'preface.md': '',
    'ch0.md': '',
    'ch1.md': '',
    'ch2.md': '',
    'ch3.md': '',
    'app-a.md': '',
    'app-b.md': '',
    'license.md': '',
  };

  it('appendices after parts get their own heading; other section groups get none', () => {
    memfs.vol.fromJSON(bookFiles);
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', bookToc);
    expect(simplifyPages(proj.pages)).toEqual([
      { file: 'preface.md', slug: 'preface', level: 0, section: 'frontmatter' },
      { file: 'ch0.md', slug: 'ch0', level: 0, section: 'chapters' },
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { file: 'ch2.md', slug: 'ch2', level: 0, section: 'chapters' },
      { level: -1, section: 'parts', title: 'Part II — Applications' },
      { file: 'ch3.md', slug: 'ch3', level: 0, section: 'chapters' },
      { level: -1, section: 'appendices', title: 'Appendices' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
      { file: 'app-b.md', slug: 'app-b', level: 0, section: 'appendices' },
      { level: -1, title: 'Back Matter' },
      { file: 'license.md', slug: 'license', level: 0 },
    ]);
  });

  it('the appendices heading leaves appendix numbering as it was (A, B)', () => {
    memfs.vol.fromJSON(bookFiles);
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', bookToc);
    const meta = computeSectionMetadata(proj.pages);
    const byFile = (name: string) =>
      [...meta.entries()].find(([file]) => basename(file) === name)?.[1];
    // The first appendix page restarts the heading_1 counter, so it is "A"
    // and the next "B"; the title-only entry takes no part in it.
    expect(byFile('ch3.md')).toEqual({ section: 'chapters', firstInSection: false });
    expect(byFile('app-a.md')).toEqual({ section: 'appendices', firstInSection: true });
    expect(byFile('app-b.md')).toEqual({ section: 'appendices', firstInSection: false });
    expect(byFile('license.md')).toEqual({ section: undefined, firstInSection: false });
    expect(meta.size).toBe(8);
  });

  it('appendices without parts: no heading, the pages sit beside the chapters as before', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '', 'license.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      { title: 'Chapters', section: 'chapters', children: [{ file: 'ch1' }] },
      { title: 'Appendices', section: 'appendices', children: [{ file: 'app-a' }] },
      { title: 'Back Matter', children: [{ file: 'license' }] },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { file: 'ch1.md', slug: 'ch1', level: 1, section: 'chapters' },
      { file: 'app-a.md', slug: 'app-a', level: 1, section: 'appendices' },
      { level: 1, title: 'Back Matter' },
      { file: 'license.md', slug: 'license', level: 2 },
    ]);
  });

  it('appendices inside a part: no heading, as there is no level between the part and its pages', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [
          { file: 'ch1' },
          { title: 'Appendices', section: 'appendices', children: [{ file: 'app-a' }] },
        ],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
    ]);
  });

  it('appendices inside a logical group still get a heading', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      { title: 'Theory', section: 'parts', children: [{ file: 'ch1' }] },
      {
        title: 'End matter',
        section: 'backmatter',
        children: [{ title: 'Appendices', section: 'appendices', children: [{ file: 'app-a' }] }],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { level: -1, section: 'appendices', title: 'Appendices' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
    ]);
  });

  it('the appendices heading moves no entry under it: a sub-group and a link keep their level', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '', 'app-b.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      { title: 'Theory', section: 'parts', children: [{ file: 'ch1' }] },
      {
        title: 'Appendices',
        section: 'appendices',
        children: [
          { file: 'app-a' },
          { title: 'Proofs', children: [{ file: 'app-b' }] },
          { title: 'Data', url: 'https://example.org/data' },
        ],
      },
    ]);
    // Without the heading these are the same entries at the same levels.
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { level: -1, section: 'appendices', title: 'Appendices' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
      { level: -1, title: 'Proofs' },
      { file: 'app-b.md', slug: 'app-b', level: 0, section: 'appendices' },
      { level: -1, title: 'Data', url: 'https://example.org/data' },
    ]);
  });

  it('appendices nested in appendices get one heading', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'app-a.md': '', 'app-b.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      { title: 'Theory', section: 'parts', children: [{ file: 'ch1' }] },
      {
        title: 'Appendices',
        section: 'appendices',
        children: [
          { file: 'app-a' },
          { title: 'More', section: 'appendices', children: [{ file: 'app-b' }] },
        ],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { level: -1, section: 'appendices', title: 'Appendices' },
      { file: 'app-a.md', slug: 'app-a', level: 0, section: 'appendices' },
      { file: 'app-b.md', slug: 'app-b', level: 0, section: 'appendices' },
    ]);
  });

  it('numbering.parts.format overrides Roman default', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '' });
    primeProjectConfig('.', {
      numbering: { book: { enabled: true }, parts: { format: 'arabic' } },
    });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }],
      },
    ]);
    expect(simplifyPages(proj.pages)[0]).toEqual({
      level: -1,
      section: 'parts',
      title: 'Part 1 — Theory',
    });
  });

  it('numbering.parts.label overrides "Part %s" default', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '' });
    primeProjectConfig('.', {
      numbering: { book: { enabled: true }, parts: { label: 'Book %s' } },
    });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }],
      },
    ]);
    expect(simplifyPages(proj.pages)[0]).toEqual({
      level: -1,
      section: 'parts',
      title: 'Book I — Theory',
    });
  });

  it('skips part formatting when book mode is off', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '' });
    // No book.enabled — formatting should not fire; raw title used.
    primeProjectConfig('.', {});
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }],
      },
    ]);
    expect(simplifyPages(proj.pages)[0]).toEqual({
      level: -1,
      section: 'parts',
      title: 'Theory',
    });
  });

  it('children of section: parts default to section: chapters', () => {
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }],
      },
    ]);
    const chPage = simplifyPages(proj.pages).find(
      (p): p is { file: string; section: string; slug: string; level: number } =>
        'file' in p && p.file === 'ch1.md',
    );
    expect(chPage?.section).toBe('chapters');
  });

  it('FileEntry with section: parts does NOT trigger the parts level shift', () => {
    // Regression for Copilot review #2 on PR #26: hasPartsSubtree must
    // match the emission predicate exactly. A FileEntry tagged with
    // section: parts is malformed (a divider can't be a file), so it
    // gets downgraded to section: chapters without emitting a folder —
    // and crucially must not shift the top-level level to -1.
    memfs.vol.fromJSON({ 'index.md': '', 'rogue.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      // FileEntry with section: parts — should be treated as a regular
      // page (no part folder, no level shift). The section downgrades
      // to 'chapters' via the parts→chapters child-default rule.
      { file: 'rogue', section: 'parts' } as any,
    ]);
    const page = simplifyPages(proj.pages).find(
      (p): p is { file: string; section: string; slug: string; level: number } =>
        'file' in p && p.file === 'rogue.md',
    );
    expect(page?.level).toBe(1); // not -1
    expect(page?.section).toBe('chapters');
    // No part divider folder emitted.
    expect(proj.pages.some((p) => !('file' in p) && p.section === 'parts')).toBe(false);
  });

  it('parts compose with numbering.proof.scope: section (#28 interaction)', () => {
    // Smoke test: setting `numbering.proof.scope: section` (the LaTeX-style
    // section-scoped numbering shipped in #28) must not perturb the parts
    // TOC parser. The two features operate at different layers — parts
    // are a TOC artefact; scope is an in-page counter — but a future
    // change that accidentally couples them (e.g. by reading scope inside
    // fromTOC) would silently regress book-dp2-style projects. Pin the
    // expected parts output with scope in the project config and assert
    // it matches the same output without scope.
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '', 'ch2.md': '' });
    primeProjectConfig('.', {
      numbering: {
        book: { enabled: true },
        proof: { scope: 'section' },
      },
    });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Theory',
        section: 'parts',
        children: [{ file: 'ch1' }, { file: 'ch2' }],
      },
    ]);
    expect(simplifyPages(proj.pages)).toEqual([
      { level: -1, section: 'parts', title: 'Part I — Theory' },
      { file: 'ch1.md', slug: 'ch1', level: 0, section: 'chapters' },
      { file: 'ch2.md', slug: 'ch2', level: 0, section: 'chapters' },
    ]);
  });

  it('no parts in TOC → top-level level stays at 1 (regression)', () => {
    // Existing TOCs without parts must not have their page levels shifted
    // by the parts auto-detection.
    memfs.vol.fromJSON({ 'index.md': '', 'ch1.md': '' });
    primeProjectConfig('.', { numbering: { book: { enabled: true } } });
    const proj = projectFromTOC(session, '.', [
      { file: 'index' },
      {
        title: 'Chapters',
        section: 'chapters',
        children: [{ file: 'ch1' }],
      },
    ]);
    const chPage = simplifyPages(proj.pages).find(
      (p): p is { file: string; section: string; slug: string; level: number } =>
        'file' in p && p.file === 'ch1.md',
    );
    expect(chPage?.level).toBe(1);
  });
});
