import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { ISession } from './types.js';

export function computeHash(content: string) {
  return createHash('md5').update(content).digest('hex');
}

export function isDirectory(file: string): boolean {
  return fs.lstatSync(file).isDirectory();
}

/** Writes a file ensuring that the directory exists */
export function writeFileToFolder(
  filename: string,
  data: string | NodeJS.ArrayBufferView,
  opts?: fs.WriteFileOptions,
) {
  if (!fs.existsSync(filename)) fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, data, opts);
}

/* Replacement for path.parse that handles multi-extensions, like .tar.gz */
/* Could make this more complex and filter edge cases like report.2026.final.pdf */
export function parseMultiExt(filepath: string) {
  const parsed = path.parse(filepath);
  // Everything from the first dot on is the extension; a leading dot is
  // part of the name, so `.bashrc` has no extension.
  const dot = parsed.base.indexOf('.', parsed.base.startsWith('.') ? 1 : 0);
  const ext = dot === -1 ? '' : parsed.base.slice(dot);

  return { ...parsed, ext, name: parsed.base.slice(0, parsed.base.length - ext.length) };
}

/** The md5 of files' content, by path, modification time and size */
const contentHashes = new Map<string, string>();

/** The size of the chunks a file is read in to hash it */
const HASH_CHUNK_SIZE = 1024 * 1024;

/**
 * The md5 of a file's content, as hex.
 *
 * The file is read in chunks, so a large file is never held in memory, and its hash is
 * remembered for its path, modification time and size, so a file that a build refers to
 * many times is read once.
 */
export function hashFileContent(file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    const { mtimeMs, size } = fs.fstatSync(fd);
    const key = `${path.resolve(file)}\0${mtimeMs}\0${size}`;
    const cached = contentHashes.get(key);
    if (cached) return cached;
    const hash = createHash('md5');
    const buffer = Buffer.alloc(Math.max(1, Math.min(size, HASH_CHUNK_SIZE)));
    let bytesRead: number;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, bytesRead));
    }
    const digest = hash.digest('hex');
    contentHashes.set(key, digest);
    return digest;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The name of a file's copy in a static folder: the start of its name, a hash of its
 * content and its extension, as in `my-plot-<md5>.png` for `figures/my-plot.png`.
 *
 * The name depends only on the file's name and content, so a file keeps its name from one
 * build and checkout to the next until its content changes.
 */
export function hashedFileName(file: string): string {
  const { name, ext } = parseMultiExt(file);
  return `${name.slice(0, 20)}-${hashFileContent(file)}${ext}`;
}

/**
 * Copy an existing file to writeFolder, named by a hash of its content (`hashedFileName`)
 *
 * If the hashed file already exists, this does nothing
 */
export function hashAndCopyStaticFile(
  session: ISession,
  file: string,
  writeFolder: string,
  errorLogFn?: (m: string) => void,
) {
  const logError = (message: string) => {
    if (errorLogFn) {
      errorLogFn(message);
    } else {
      session.log.error(message);
    }
  };
  let fileHash: string;
  try {
    fileHash = hashedFileName(file);
  } catch {
    logError(`Error reading file ${file}`);
    return undefined;
  }
  const destination = path.join(writeFolder, fileHash);
  if (fs.existsSync(destination)) {
    session.log.debug(`Cached file found for: ${file}`);
  } else {
    try {
      if (!fs.existsSync(writeFolder)) fs.mkdirSync(writeFolder, { recursive: true });
      fs.copyFileSync(file, destination);
      session.log.debug(`File successfully copied: ${file}`);
    } catch {
      logError(`Error copying file to ${writeFolder}`);
      return undefined;
    }
  }
  return fileHash;
}

/**
 * Copy "file" maintaining original relative path to "from" directory with final "to" directory
 *
 * If "file" is not inside "from" folder, the file is not copied.
 */
export function copyFileMaintainPath(
  session: ISession,
  file: string,
  from: string,
  to: string,
  errorLogFn?: (m: string) => void,
) {
  // File must be inside "from" folder
  if (!path.resolve(file).startsWith(path.resolve(from))) {
    const message = `Cannot include files outside of 'from' directory: ${file}\n\n`;
    if (errorLogFn) {
      errorLogFn(message);
    } else {
      session.log.error(message);
    }
    return undefined;
  }
  const destination = path.resolve(to, path.relative(from, file));
  const destinationFolder = path.dirname(destination);
  try {
    if (!fs.existsSync(destinationFolder)) fs.mkdirSync(destinationFolder, { recursive: true });
    fs.copyFileSync(file, destination);
    session.log.debug(`File successfully copied: ${file}`);
    return destination;
  } catch {
    const message = `Error copying file to: ${to}`;
    if (errorLogFn) {
      errorLogFn(message);
    } else {
      session.log.error(message);
    }
    return undefined;
  }
}

/**
 * Copy "file" to "to" directory.
 *
 * If a file already exists with the basename of "file" inside "to" directory, it is not copied.
 */
export function copyFileToFolder(
  session: ISession,
  file: string,
  to: string,
  errorLogFn?: (m: string) => void,
) {
  const destination = path.join(to, path.basename(file));
  if (fs.existsSync(destination)) {
    const message = `File already exists with name: ${path.basename(file)}`;
    if (errorLogFn) {
      errorLogFn(message);
    } else {
      session.log.error(message);
    }
  }
  const destinationFolder = path.dirname(destination);
  try {
    if (!fs.existsSync(destinationFolder)) fs.mkdirSync(destinationFolder, { recursive: true });
    fs.copyFileSync(file, destination);
    session.log.debug(`File successfully copied: ${file}`);
    return destination;
  } catch {
    const message = `Error copying file to: ${to}`;
    if (errorLogFn) {
      errorLogFn(message);
    } else {
      session.log.error(message);
    }
    return undefined;
  }
}
