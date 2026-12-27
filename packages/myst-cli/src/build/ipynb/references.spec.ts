import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExportFormats } from 'myst-frontmatter';
import { Session } from '../../session/session.js';
import { runIpynbExport } from './index.js';

describe('references in an exported notebook', () => {
  let project: string;

  /** Write a file in the project and return its path */
  const write = (name: string, lines: string[]) => {
    const file = path.join(project, name);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    return file;
  };
  /** The Markdown of the notebook exported from a page */
  const exportPage = async (file: string) => {
    const output = path.join(project, 'exports', 'page.ipynb');
    await runIpynbExport(
      new Session(),
      file,
      { format: ExportFormats.ipynb, output, articles: [{ file }] },
      { projectPath: project },
    );
    const notebook = JSON.parse(fs.readFileSync(output, 'utf-8'));
    return notebook.cells.map((cell: any) => cell.source.join('')).join('\n\n');
  };

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-ipynb-references-'));
    write('myst.yml', ['version: 1', 'project:', '  title: T']);
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  it('writes the references in content embedded from another page, and equation tags', async () => {
    write('source.md', [
      '$$ q = 1 \\tag{Q} $$ (eq-tag)',
      '',
      '```{exercise}',
      ':label: ex-refs',
      '',
      'See {eq}`eq-tag`, [](#eq-tag) and [this one](#eq-tag).',
      '```',
    ]);
    const page = write('index.md', [
      '```{embed} #ex-refs',
      '```',
      '',
      'Then {eq}`eq-tag` and {numref}`Equation %s <eq-tag>`.',
    ]);
    const markdown = await exportPage(page);
    expect(markdown).toContain('See (Q), (Q) and this one.');
    expect(markdown).toContain('Then (Q) and Equation Q.');
  });

  it('writes what an embedded page itself embeds and links to', async () => {
    write('third.md', ['(para)=', 'The third page links to [the source](./source.md).']);
    write('source.md', [
      '---',
      'title: Source',
      '---',
      '',
      '````{exercise}',
      ':label: ex-nested',
      '',
      '```{embed} #para',
      '```',
      '````',
    ]);
    const page = write('index.md', ['```{embed} #ex-nested', '```']);
    const markdown = await exportPage(page);
    expect(markdown).toContain('The third page links to [the source](/source).');
  });
});
