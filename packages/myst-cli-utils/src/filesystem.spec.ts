import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  hashAndCopyStaticFile,
  hashedFileName,
  hashFileContent,
  parseMultiExt,
} from './filesystem';
import type { ISession } from './types';

describe('parseMultiExt', () => {
  it.each([
    ['image.png', 'image', '.png'],
    ['archive.tar.gz', 'archive', '.tar.gz'],
    ['report.2026.final.pdf', 'report', '.2026.final.pdf'],
    ['README', 'README', ''],
    ['.bashrc', '.bashrc', ''],
    ['.hidden.tar.gz', '.hidden', '.tar.gz'],
  ])('splits %s into name and full extension', (base, name, ext) => {
    expect(parseMultiExt(base)).toMatchObject({ name, ext, base });
  });
  it('keeps the directory fields from path.parse', () => {
    const file = path.join('some', 'folder', 'archive.tar.gz');
    expect(parseMultiExt(file)).toMatchObject({
      dir: path.join('some', 'folder'),
      base: 'archive.tar.gz',
      name: 'archive',
      ext: '.tar.gz',
    });
  });
});

describe('hashedFileName and hashAndCopyStaticFile', () => {
  let folder: string;
  let writeFolder: string;
  let session: ISession;

  const md5 = (content: string | Buffer) => createHash('md5').update(content).digest('hex');
  /** Write a file in the test folder and return its path */
  const write = (relative: string, content: string | Buffer) => {
    const file = path.join(folder, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'myst-cli-utils-hash-'));
    writeFolder = path.join(folder, 'public');
    session = {
      log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as unknown as ISession;
  });

  afterEach(() => {
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it('names a file by the start of its name, a hash of its content and its extension', () => {
    const file = write('figures/plot.png', 'PLOT');
    expect(hashedFileName(file)).toBe(`plot-${md5('PLOT')}.png`);
  });

  it('keeps a multi-part extension and shortens a long name to 20 characters', () => {
    expect(hashedFileName(write('data.tar.gz', 'DATA'))).toBe(`data-${md5('DATA')}.tar.gz`);
    expect(hashedFileName(write(`${'a'.repeat(30)}.png`, 'A'))).toBe(
      `${'a'.repeat(20)}-${md5('A')}.png`,
    );
  });

  it('gives a file the same name after its modification time changes, as in a fresh checkout', () => {
    const file = write('plot.png', 'PLOT');
    const before = hashedFileName(file);
    fs.utimesSync(file, new Date('2001-01-01'), new Date('2001-01-01'));
    expect(hashedFileName(file)).toBe(before);
  });

  it('gives the same name to the same file in two folders', () => {
    expect(hashedFileName(write('one/plot.png', 'PLOT'))).toBe(
      hashedFileName(write('two/plot.png', 'PLOT')),
    );
  });

  it('gives a new name once the content changes, even at the same size', () => {
    const file = write('plot.png', 'AAAA');
    const before = hashedFileName(file);
    fs.writeFileSync(file, 'BBBB');
    // A later modification time, as an edit gives
    fs.utimesSync(file, new Date('2030-01-01'), new Date('2030-01-01'));
    expect(hashedFileName(file)).toBe(`plot-${md5('BBBB')}.png`);
    expect(hashedFileName(file)).not.toBe(before);
  });

  it('hashes a file larger than one read, and an empty file', () => {
    const big = Buffer.alloc(3 * 1024 * 1024 + 7, 'ab');
    expect(hashFileContent(write('big.bin', big))).toBe(md5(big));
    expect(hashFileContent(write('empty.txt', ''))).toBe(md5(''));
  });

  it('copies the file into the write folder under its hashed name', () => {
    const file = write('figures/plot.png', 'PLOT');
    const name = hashAndCopyStaticFile(session, file, writeFolder);
    expect(name).toBe(`plot-${md5('PLOT')}.png`);
    expect(fs.readFileSync(path.join(writeFolder, name as string), 'utf8')).toBe('PLOT');
  });

  it('reports a file it cannot read, such as a folder, and returns undefined', () => {
    const errorLogFn = vi.fn();
    fs.mkdirSync(path.join(folder, 'a-folder'));
    expect(
      hashAndCopyStaticFile(session, path.join(folder, 'a-folder'), writeFolder, errorLogFn),
    ).toBeUndefined();
    expect(errorLogFn).toHaveBeenCalledTimes(1);
  });
});
