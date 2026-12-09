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
        message: expect.stringMatching(/^mystnb figure\.caption, figure\.name .*mystmd#114/),
      },
      {
        file: 'page.ipynb',
        cell: 3,
        line: 1,
        rule: 'mystnb-figure',
        message: expect.stringMatching(/^mystnb code_prompt_show .*mystmd#114/),
      },
    ]);
  });
});
