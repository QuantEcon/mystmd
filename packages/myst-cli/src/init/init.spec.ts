import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { Session } from '../session';
import { init } from './init';
import { planProjectSyntaxUpgrade } from './jupyter-book/syntax';
import { upgrade } from './jupyter-book/upgrade';

vi.mock('inquirer', () => ({
  default: { prompt: vi.fn(async () => ({ upgrade: true, start: false })) },
}));

const BOOK: Record<string, string> = {
  '_config.yml': 'title: A book\n',
  '_toc.yml': 'format: jb-book\nroot: intro\n',
  'intro.md': '# Intro\n\n```{code-cell} ipython3\n:hide-output: true\n\nprint(1)\n```\n',
};

function listFiles(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  fs.readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .filter((name) => !name.split(path.sep).includes('.git'))
    .forEach((name) => {
      const file = path.join(dir, name);
      if (fs.statSync(file).isFile()) files[name] = fs.readFileSync(file, 'utf-8');
    });
  return files;
}

describe('myst init on a legacy Jupyter Book', () => {
  const cwd = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-init-'));
    Object.entries(BOOK).forEach(([name, content]) => {
      fs.writeFileSync(path.join(dir, name), content);
    });
    process.chdir(dir);
  });

  afterEach(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stops on a failed rule and writes nothing', async () => {
    const before = listFiles(dir);
    await expect(init(new Session(), {})).rejects.toThrow(
      'intro.md:4: [hide-output-false] hide-output is "true"',
    );
    expect(listFiles(dir)).toEqual(before);
  });

  it('stops on a failed rule and writes no .gitignore in a git repository', async () => {
    execSync('git init -q && git add -A', { cwd: dir });
    const before = listFiles(dir);
    await expect(init(new Session(), {})).rejects.toThrow('could not be upgraded');
    expect(listFiles(dir)).toEqual(before);
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false);
  });

  it('logs the notes of an upgrade that succeeds', async () => {
    fs.writeFileSync(
      path.join(dir, 'intro.md'),
      '# Intro\n\n```{code-cell} ipython3\nfig = plt.figure()\nglue("a", fig, display=False)\nplt.show()\n```\n\n```{glue:figure} a\n```\n',
    );
    const session = new Session();
    const warn = vi.spyOn(session.log, 'warn');
    // With an option, init returns once it has written, rather than exiting
    await init(session, { project: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('may produce output'));
    expect(fs.readFileSync(path.join(dir, 'intro.md'), 'utf-8')).toContain('```{figure} #glue-a');
  });

  it('stops on a notebook it cannot read, naming it, and writes nothing', async () => {
    fs.writeFileSync(path.join(dir, 'intro.md'), '# Intro\n');
    fs.writeFileSync(path.join(dir, 'broken.ipynb'), '');
    const before = listFiles(dir);
    await expect(init(new Session(), {})).rejects.toThrow('broken.ipynb:1: [read]');
    expect(listFiles(dir)).toEqual(before);
  });
});

describe('myst upgrade', () => {
  const cwd = process.cwd();
  let dir: string;

  function inProject(files: Record<string, string>) {
    Object.entries(files).forEach(([name, content]) => {
      fs.writeFileSync(path.join(dir, name), content);
    });
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-upgrade-'));
    process.chdir(dir);
  });

  afterEach(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('upgrades only the syntax beside a myst.yaml, and writes no myst.yml', async () => {
    inProject({
      ...BOOK,
      'intro.md': '# Intro\n\nSee {doc}`intro`.\n',
      'myst.yaml': 'version: 1\nproject: {}\n',
    });
    await upgrade(new Session(), { backup: false });
    expect(fs.existsSync('myst.yml')).toBe(false);
    expect(fs.existsSync('_config.yml')).toBe(true);
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('# Intro\n\nSee [](./intro.md).\n');
  });

  it('finds a page with a non-ASCII name in a git repository', async () => {
    inProject({ 'intro.md': 'See {doc}`café`.\n', 'café.md': '# Café\n' });
    execSync('git init -q && git add -A', { cwd: dir });
    await upgrade(new Session(), { syntaxOnly: true, backup: false });
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See [](./café.md).\n');
  });

  it('carries the intersphinx mapping into myst.yml, so that a second run passes', async () => {
    inProject({
      ...BOOK,
      '_config.yml':
        'title: A book\nsphinx:\n  config:\n    intersphinx_mapping:\n      numpy: [https://numpy.org/doc/stable, null]\n',
      'intro.md': '# Intro\n\nSee {any}`numpy.array`.\n',
    });
    await upgrade(new Session(), { backup: false });
    expect(fs.readFileSync('myst.yml', 'utf-8')).toContain('url: https://numpy.org/doc/stable');
    await upgrade(new Session(), { backup: false });
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('# Intro\n\nSee {any}`numpy.array`.\n');
  });

  it('does not count a label in an {only} latex block as a target, as the block is deleted', async () => {
    inProject({
      'intro.md': '# Intro\n\nSee [the note](pdf-note).\n',
      'notes.md': '# Notes\n\n```{only} latex\n(pdf-note)=\nA note for the PDF.\n```\n',
    });
    await expect(upgrade(new Session(), { syntaxOnly: true, backup: false })).rejects.toThrow(
      'intro.md:3: [label-links] link to "pdf-note" is neither a target in the project nor a file',
    );
  });

  it('finds a page not yet added to git, and leaves out the files git ignores', async () => {
    inProject({ 'intro.md': 'See {doc}`new`.\n', '.gitignore': '_build/\n' });
    execSync('git init -q && git add -A', { cwd: dir });
    fs.mkdirSync('_build');
    inProject({ 'new.md': '# New\n', '_build/old.md': 'See {doc}`gone`.\n' });
    await upgrade(new Session(), { syntaxOnly: true, backup: false });
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See [](./new.md).\n');
    expect(fs.readFileSync('_build/old.md', 'utf-8')).toBe('See {doc}`gone`.\n');
  });

  it('leaves out untracked build outputs and checkpoints that .gitignore does not list', async () => {
    inProject({ 'intro.md': 'See {doc}`intro`.\n' });
    execSync('git init -q && git add -A', { cwd: dir });
    fs.mkdirSync('_build/html', { recursive: true });
    fs.mkdirSync('.ipynb_checkpoints');
    inProject({
      '_build/html/old.md': 'See {doc}`gone`.\n',
      '.ipynb_checkpoints/intro-checkpoint.md': 'See {doc}`gone`.\n',
    });
    await upgrade(new Session(), { syntaxOnly: true, backup: false });
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See [](./intro.md).\n');
    expect(fs.readFileSync('.ipynb_checkpoints/intro-checkpoint.md', 'utf-8')).toBe(
      'See {doc}`gone`.\n',
    );
  });

  it('labels the cells of a key glued on two pages apart, and a second run changes nothing', async () => {
    const page =
      '```{code-cell} ipython3\nfig = plt.figure()\nglue("a", fig)\n```\n\n```{glue:figure} a\n```\n';
    inProject({ 'two.md': page, 'one.md': page });
    await upgrade(new Session(), { syntaxOnly: true, backup: false });
    expect(fs.readFileSync('one.md', 'utf-8')).toContain('```{figure} #glue-a\n');
    expect(fs.readFileSync('two.md', 'utf-8')).toContain('```{figure} #glue-two-a\n');
    const upgraded = listFiles(dir);
    await upgrade(new Session(), { syntaxOnly: true, backup: false });
    expect(listFiles(dir)).toEqual(upgraded);
  });

  it('fails where two pages would still make one glue label, naming both pages', async () => {
    const glued = (...keys: string[]) =>
      keys
        .map(
          (key) =>
            `\`\`\`{code-cell} ipython3\nfig = plt.figure()\nglue("${key}", fig)\n\`\`\`\n\n\`\`\`{glue:figure} ${key}\n\`\`\`\n`,
        )
        .join('\n');
    fs.mkdirSync('a');
    // 0.md keeps glue-x and glue-bar-x; the others name their page
    inProject({
      '0.md': glued('x', 'bar-x'),
      'a-b.md': glued('x'),
      'a/b.md': glued('x'),
      'foo-bar.md': glued('x'),
      'foo.md': glued('bar-x'),
    });
    const { report } = await planProjectSyntaxUpgrade(new Session());
    expect(report.failures.map(({ file, rule, message }) => ({ file, rule, message }))).toEqual(
      [
        ['a-b.md', 'a-b.md and a/b.md would each label a cell glue-a-b-x'],
        ['a/b.md', 'a/b.md and a-b.md would each label a cell glue-a-b-x'],
        ['foo-bar.md', 'foo-bar.md and foo.md would each label a cell glue-foo-bar-x'],
        ['foo.md', 'foo.md and foo-bar.md would each label a cell glue-foo-bar-x'],
      ].map(([file, message]) => ({
        file,
        rule: 'glue-figure',
        message: expect.stringContaining(message),
      })),
    );
    expect(report.changes.filter(({ file }) => file === '0.md').map(({ after }) => after)).toEqual(
      expect.arrayContaining(['```{figure} #glue-x', '```{figure} #glue-bar-x']),
    );
  });

  it('fails on the mystnb metadata of a notebook code cell, naming the file and the cell', async () => {
    const cell = (metadata: Record<string, unknown>) => ({
      cell_type: 'code',
      metadata,
      source: ['plt.show()'],
      outputs: [],
      execution_count: null,
    });
    const notebook = {
      cells: [
        { cell_type: 'markdown', metadata: {}, source: ['# A notebook'] },
        cell({ tags: ['hide-input'] }),
        cell({ mystnb: { figure: { caption: 'A walk', name: 'fig-walk' } } }),
        cell({ mystnb: { code_prompt_show: 'Show' } }),
      ],
      metadata: {},
      nbformat: 4,
      nbformat_minor: 5,
    };
    inProject({ 'page.ipynb': JSON.stringify(notebook) });
    const { report } = await planProjectSyntaxUpgrade(new Session());
    expect(report.failures).toEqual([
      {
        file: 'page.ipynb',
        cell: 2,
        line: 1,
        rule: 'mystnb-figure',
        message: expect.stringMatching(
          /^mystnb figure\.caption, figure\.name .*own label, caption, width and alt metadata/,
        ),
      },
      {
        file: 'page.ipynb',
        cell: 3,
        line: 1,
        rule: 'mystnb-figure',
        message: expect.stringMatching(/^mystnb code_prompt_show .*does not read mystnb metadata/),
      },
    ]);
  });

  it('reports every document it cannot read as a failure, and writes nothing', async () => {
    inProject({
      'intro.md': 'See {doc}`intro`.\n',
      'empty.ipynb': '',
      'corrupt.ipynb': '{"cells": [',
      'no-cells.ipynb': '{}',
    });
    await expect(
      upgrade(new Session(), { syntaxOnly: true, backup: false, report: 'report.json' }),
    ).rejects.toThrow('could not be upgraded');
    const report = JSON.parse(fs.readFileSync('report.json', 'utf-8'));
    expect(report.failures.map(({ file, rule }: any) => ({ file, rule }))).toEqual([
      { file: 'corrupt.ipynb', rule: 'read' },
      { file: 'empty.ipynb', rule: 'read' },
      { file: 'no-cells.ipynb', rule: 'read' },
    ]);
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See {doc}`intro`.\n');
  });

  it('skips a file git lists that is missing on disk, with a notice', async () => {
    inProject({ 'intro.md': 'See {doc}`intro`.\n', 'gone.md': '# Gone\n' });
    execSync('git init -q && git add -A', { cwd: dir });
    fs.rmSync('gone.md');
    await upgrade(new Session(), { syntaxOnly: true, backup: false, report: 'report.json' });
    const report = JSON.parse(fs.readFileSync('report.json', 'utf-8'));
    expect(report.notices.map(({ file, rule }: any) => ({ file, rule }))).toEqual([
      { file: 'gone.md', rule: 'read' },
    ]);
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See [](./intro.md).\n');
  });

  it('fails on a {doc} to a file git lists that is missing on disk', async () => {
    inProject({ 'intro.md': 'See {doc}`gone`.\n', 'gone.md': '# Gone\n' });
    execSync('git init -q && git add -A', { cwd: dir });
    fs.rmSync('gone.md');
    await expect(upgrade(new Session(), { syntaxOnly: true, backup: false })).rejects.toThrow(
      'intro.md:1: [doc-links] {doc} target "gone"',
    );
    expect(fs.readFileSync('intro.md', 'utf-8')).toBe('See {doc}`gone`.\n');
  });
});
