/**
 * A line-level scanner for the fenced blocks of a MyST document.
 *
 * The upgrade rules rewrite source text, so they need exact line numbers for
 * every construct they touch, including constructs nested in the body of a
 * directive that `mystParse` does not know (an `{only}` or a `{prf:Theorem}`
 * body is not parsed, so nothing inside it has a position). This scanner
 * follows the fence rules instead: a block opens with three or more
 * backticks, tildes or colons and closes with the first bare run of the same
 * character that is at least as long. The bodies of directives are scanned
 * recursively, except for directives whose body is a listing rather than
 * content (a code cell, a code block, a raw block, maths), which are treated
 * as code, as an unnamed fence is. A listing left open runs to the end of its
 * container, as markdown-it closes it.
 *
 * What is code is settled by mystmd's own parser: every line of a code block
 * it finds, fenced or indented, in a list item, a blockquote or a directive
 * body, is code, and no block opens or closes on it. The fence rules alone
 * miss a fence opened on the line of a list item (and take its closing fence
 * for an opening one) and indented code.
 *
 * A directive the parser finds that the scanner does not open, one opened on
 * the line of a list item or in a blockquote, or one left open, is listed as
 * unread, for the rules that act on it to fail. Its lines are classified as
 * the scanner would classify them: its fences are not prose and open no block,
 * and its body is code for a listing and content otherwise.
 */

import { createTokenizer, tokensToMyst } from 'myst-parser';
import type { GenericNode } from 'myst-common';
import { selectAll } from 'unist-util-select';

// mystmd trims the name in the braces: `{ note }` is a `{note}`
const FENCE_OPEN = /^(\s*)(`{3,}|:{3,}|~{3,})\s*(?:\{\s*([^}\s]+)\s*\})?\s*(.*?)\s*$/;

const closingFence = (marker: string) => new RegExp(`^\\s*\\${marker[0]}{${marker.length},}\\s*$`);

const HTML_COMMENT_OPEN = /^\s*<!--/;

/** Directives whose body is a listing, not Markdown content */
export const LISTING_DIRECTIVES = new Set([
  'code-cell',
  'code-block',
  'code',
  'sourcecode',
  'literalinclude',
  'math',
  'raw',
  'eval-rst',
  'mermaid',
  'csv-table',
]);

export type Block = {
  /** A named directive, or a code fence (a fence with no `{name}`) */
  kind: 'directive' | 'code';
  /** The directive name, as written */
  name?: string;
  /** The text after the directive name, or the info string of a code fence */
  argument: string;
  indent: string;
  marker: string;
  /** 0-based index of the opening fence line */
  open: number;
  /** 0-based index of the closing fence line, or the end of the container for a listing left open */
  close: number;
  /** Whether a closing fence ends the block; only a listing is left open */
  closed: boolean;
  /** Lines `[start, end)` of the option block; `yaml` when it is a `---` block (delimiters included) */
  options: { start: number; end: number; yaml: boolean };
  /** 0-based index of the first body line */
  bodyStart: number;
  /** Whether the body is a listing (code) rather than Markdown content */
  listing: boolean;
  parent?: Block;
};

export type ScannedDocument = {
  /** Every block, outermost first, in document order: a closed one, or a listing left open */
  blocks: Block[];
  /** Lines that are not Markdown prose: frontmatter, code blocks, listing bodies, MyST and HTML comments */
  code: boolean[];
  /** Lines that open or close a block */
  fence: boolean[];
  /** 0-based index of the first line after the frontmatter */
  frontmatterEnd: number;
  /** The directives the parser finds that the scanner does not open, in document order */
  unread: UnreadDirective[];
};

export type UnreadDirective = {
  /** 0-based index of the opening line */
  open: number;
  /** The directive name, as written */
  name: string;
  /** The options, as the parser reads them */
  options: Record<string, unknown>;
  /** 0-based index of the less-indented line that ends its list item before its closing fence */
  cut?: number;
};

function scanOptions(lines: string[], open: number, close: number) {
  let k = open + 1;
  if (k < close && lines[k].trim() === '---') {
    for (let m = k + 1; m < close; m++) {
      if (lines[m].trim() === '---') {
        return { start: k, end: m + 1, yaml: true };
      }
    }
    return { start: k, end: k, yaml: false };
  }
  while (k < close && /^\s*:[\w-]+:/.test(lines[k])) k++;
  return { start: open + 1, end: k, yaml: false };
}

type LineRange = { start: number; end: number };

type ParsedDirective = LineRange & { name: string; options: Record<string, unknown> };

/**
 * The lines `[start, end]` of the code blocks that mystmd's parser finds,
 * fenced or indented, and of its directives, at any depth, outermost first
 *
 * The tree is taken before directives run, so that the body of every
 * directive is parsed, one that mystmd does not know (an `{only}`, an
 * `{exercise}`) included. A directive, a code cell among them, is not a code
 * block.
 *
 * A node is kept only where the source holds it: the parser shifts the lines
 * in a directive body that has `---` lines after a YAML option block, and a
 * shifted range would hide prose. A code block's text must follow a fence on
 * its first line, or be indented there; a directive's first line must name it.
 */
function parseBlocks(lines: string[]): { code: LineRange[]; directives: ParsedDirective[] } {
  const content = lines.join('\n');
  const tree = tokensToMyst(content, createTokenizer().parse(content, {}));
  const nodes = (type: string) =>
    (selectAll(type, tree) as GenericNode[]).filter(({ position }) => position);
  const range = ({ position }: GenericNode) => ({
    start: position!.start.line - 1,
    end: Math.min(position!.end.line, lines.length) - 1,
  });
  const holdsCode = (node: GenericNode) => {
    const { start, end } = range(node);
    const text: string[] = (node.value ?? '').split('\n');
    // Whether the text is found from line `start + offset`, indented when it
    // must be. Leading whitespace is left out of the comparison, since the
    // parser turns a tab that indentation partly takes into spaces
    const at = (offset: number, indented: boolean) =>
      text.every((line, j) => {
        const source = lines[start + offset + j];
        const rest = line.trimStart();
        if (start + offset + j > end || !source?.endsWith(rest)) return false;
        if (!indented || !rest) return true;
        return indentWidth(source.slice(0, source.length - rest.length)) >= 4;
      });
    const fenced =
      /(`{3,}|~{3,}|:{3,})/.test(lines[start]) &&
      at(1, false) &&
      (end === start + text.length || /^[\s>]*(`{3,}|~{3,}|:{3,})\s*$/.test(lines[end]));
    return fenced || at(0, true);
  };
  return {
    code: nodes('code').filter(holdsCode).map(range),
    directives: nodes('mystDirective')
      .filter((node) => namesDirective(lines[range(node).start], node.name))
      .map((node) => ({
        ...range(node),
        name: node.name as string,
        options: node.options ?? {},
      })),
  };
}

/**
 * The width of the text before a line's content, a tab reaching the next multiple of 4
 */
function indentWidth(prefix: string): number {
  let width = 0;
  for (const c of prefix) width = c === '\t' ? width + 4 - (width % 4) : width + 1;
  return width;
}

/**
 * The line that ends a directive before its closing fence by being indented
 * less than its list item, if one does
 *
 * The line follows the directive as the parser reads it (to `end`), and is
 * indented less than the opening fence; a fence that would have closed the
 * directive comes after it, within the block that holds the directive.
 */
function cutLine(lines: string[], blocks: Block[], open: number, end: number): number | undefined {
  const [, indent, marker] = FENCE_OPEN.exec(lines[open]) ?? [];
  const cut = end + 1;
  if (marker === undefined || !lines[cut]?.trim()) return undefined;
  if (indentWidth(/^\s*/.exec(lines[cut])![0]) >= indentWidth(indent)) return undefined;
  const holders = blocks.filter((block) => block.open < open && open < block.close);
  const to = Math.min(lines.length, ...holders.map((block) => block.close));
  // The first fence of its kind, no shorter: one with an info string opens another block
  const sameKind = new RegExp(`^\\s*\\${marker[0]}{${marker.length},}`);
  const next = lines.slice(cut, to).find((line) => sameKind.test(line));
  return next !== undefined && closingFence(marker).test(next) ? cut : undefined;
}

/**
 * Whether a line names a directive in braces, as mystmd reads a name (`{note}`, `{ note }`)
 */
export function namesDirective(line: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\{\\s*${escaped}\\s*\\}`).test(line);
}

/**
 * Whether a line opens a directive as the scanner reads one
 */
function opensDirective(line: string): boolean {
  return FENCE_OPEN.exec(line)?.[3] !== undefined;
}

function scanRange(
  lines: string[],
  from: number,
  to: number,
  parent: Block | undefined,
  doc: ScannedDocument,
  skip: boolean[],
  ends: Map<number, number>,
) {
  let i = from;
  while (i < to) {
    // A line of a code block, or of a directive the scanner cannot read, is
    // not scanned: no block or comment opens on it
    if (skip[i]) {
      i += 1;
      continue;
    }
    // An HTML comment that opens a line is an HTML block: it runs to the end
    // of the line holding its `-->`, or to the end of its container, and no
    // fence inside it opens a block. The opening line counts, as markdown-it
    // counts it, so `<!-->` and `<!--->` end where they start
    if (HTML_COMMENT_OPEN.test(lines[i])) {
      let end = i;
      while (end < to - 1 && !lines[end].includes('-->')) end += 1;
      for (let k = i; k <= end; k++) doc.code[k] = true;
      i = end + 1;
      continue;
    }
    const match = FENCE_OPEN.exec(lines[i]);
    if (!match) {
      i += 1;
      continue;
    }
    const [, indent, marker, name, argument] = match;
    // A backtick fence's info string cannot itself contain a backtick: this is inline code
    if (marker[0] === '`' && argument.includes('`')) {
      i += 1;
      continue;
    }
    const close = closingFence(marker);
    let end = i + 1;
    while (end < to && (skip[end] || !close.test(lines[end]))) end += 1;
    const closed = end < to;
    const isDirective = name !== undefined;
    // An unnamed colon fence is a container, not code
    const listing = isDirective ? LISTING_DIRECTIVES.has(name) : marker[0] !== ':';
    // Left open, a listing runs to the end of its container; anything else is not a block
    if (!closed && !listing) {
      i += 1;
      continue;
    }
    // A directive the parser ends earlier (a listing left open in a list item,
    // say) is not opened, so it is unread: scanning goes on after its body,
    // which is code for a listing
    const parsedEnd = ends.get(i);
    const last = closed ? end : to - 1;
    if (parsedEnd !== undefined && lines.slice(parsedEnd + 1, last + 1).some((l) => l.trim())) {
      doc.fence[i] = true;
      if (listing) {
        for (let k = i + 1; k <= parsedEnd; k++) doc.code[k] = true;
      }
      // The close the scanner found, when it closes no directive of the
      // parser's (in an HTML block, say), opens nothing either
      if (closed && ![...ends.values()].includes(end)) {
        doc.fence[end] = true;
        skip[end] = true;
      }
      i = listing ? parsedEnd + 1 : i + 1;
      continue;
    }
    const options = isDirective
      ? scanOptions(lines, i, end)
      : { start: i + 1, end: i + 1, yaml: false };
    const block: Block = {
      kind: isDirective ? 'directive' : 'code',
      name,
      argument,
      indent,
      marker,
      open: i,
      close: end,
      closed,
      options,
      bodyStart: options.end,
      listing,
      parent,
    };
    doc.blocks.push(block);
    doc.fence[i] = true;
    if (closed) doc.fence[end] = true;
    if (listing) {
      for (let k = i + 1; k < end; k++) doc.code[k] = true;
    } else {
      if (options.yaml) {
        for (let k = options.start; k < options.end; k++) doc.code[k] = true;
      }
      scanRange(lines, block.bodyStart, end, block, doc, skip, ends);
    }
    i = end + 1;
  }
}

/**
 * Scan a document for its fenced blocks, and classify each line as prose or code
 */
export function scanDocument(lines: string[]): ScannedDocument {
  const doc: ScannedDocument = {
    blocks: [],
    code: lines.map(() => false),
    fence: lines.map(() => false),
    frontmatterEnd: 0,
    unread: [],
  };
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end > 0) {
      doc.frontmatterEnd = end + 1;
      for (let k = 0; k <= end; k++) doc.code[k] = true;
    }
  }
  const parsed = parseBlocks(lines);
  const skip = lines.map(() => false);
  const mark = (marks: boolean[], { start, end }: LineRange) => {
    for (let k = start; k <= end; k++) marks[k] = true;
  };
  parsed.code.forEach((range) => {
    mark(doc.code, range);
    mark(skip, range);
  });
  // A directive whose opening line the scanner cannot read (on the line of a
  // list item, in a blockquote) is classified as the scanner would classify
  // it: its fences are not prose, and open no block, and the body of a
  // listing is code
  parsed.directives.forEach(({ start, end, name }) => {
    if (doc.code[start] || opensDirective(lines[start])) return;
    const marker = /(`{3,}|:{3,}|~{3,})\s*\{/.exec(lines[start])?.[1] ?? '```';
    // Its last line closes it when it is a bare fence, after any blockquote markers
    const closed =
      end > start && new RegExp(`^[\\s>]*\\${marker[0]}{${marker.length},}\\s*$`).test(lines[end]);
    (closed ? [start, end] : [start]).forEach((line) => {
      doc.fence[line] = true;
      skip[line] = true;
    });
    if (LISTING_DIRECTIVES.has(name)) {
      const body = { start: start + 1, end: closed ? end - 1 : end };
      mark(doc.code, body);
      mark(skip, body);
    }
  });
  const ends = new Map(parsed.directives.map(({ start, end }) => [start, end]));
  scanRange(lines, doc.frontmatterEnd, lines.length, undefined, doc, skip, ends);
  // A directive the scanner did not open, outside code, is unread
  const opened = new Set(doc.blocks.map((block) => block.open));
  doc.unread = parsed.directives
    .filter(({ start }) => !opened.has(start) && !doc.code[start])
    .map(({ start, end, name, options }) => ({
      open: start,
      name,
      options,
      cut: cutLine(lines, doc.blocks, start, end),
    }));
  // MyST comments are not prose either (HTML comments are marked by scanRange)
  lines.forEach((line, index) => {
    if (!doc.code[index] && !doc.fence[index] && /^\s*%/.test(line)) doc.code[index] = true;
  });
  return doc;
}

/**
 * The end of an inline HTML comment that starts at `i`, one past its `-->`,
 * or `-1` when no closed comment starts there
 *
 * `<!-->` and `<!--->` end where they start: they hide nothing after them.
 */
function htmlCommentEnd(text: string, i: number): number {
  if (!text.startsWith('<!--', i)) return -1;
  const close = text.indexOf('-->', i + 2);
  return close < 0 ? -1 : close + 3;
}

/**
 * The body lines of a block, `[bodyStart, close)`
 */
export function blockBody(lines: string[], block: Block): string[] {
  return lines.slice(block.bodyStart, block.close);
}

/**
 * One past the last line of a block: past its closing fence, or at the end
 * of its container for a listing left open
 */
export function blockEnd(block: Block): number {
  return block.closed ? block.close + 1 : block.close;
}

/**
 * The option lines of a block, without the `---` delimiters of a YAML block
 */
export function optionLineRange(block: Block): { start: number; end: number } {
  const { start, end, yaml } = block.options;
  return yaml ? { start: start + 1, end: end - 1 } : { start, end };
}

export type Segment = {
  /** 0-based index of the first line */
  start: number;
  /** 0-based index one past the last line */
  end: number;
  text: string;
};

/**
 * Runs of consecutive prose lines: not code, not a fence, not blank.
 *
 * A role or a link cannot span a blank line or a fence, so each segment can be
 * searched on its own.
 */
export function proseSegments(lines: string[], doc: ScannedDocument): Segment[] {
  const segments: Segment[] = [];
  let start = -1;
  const flush = (end: number) => {
    if (start >= 0) {
      segments.push({ start, end, text: lines.slice(start, end).join('\n') });
      start = -1;
    }
  };
  lines.forEach((line, index) => {
    const prose = !doc.code[index] && !doc.fence[index] && line.trim() !== '';
    if (prose) {
      if (start < 0) start = index;
    } else {
      flush(index);
    }
  });
  flush(lines.length);
  return segments;
}

export type InlineRole = {
  /** Offset of the opening `{` in the text */
  start: number;
  /** Offset one past the closing backtick */
  end: number;
  name: string;
  content: string;
  /** The role as written */
  raw: string;
};

export type InlineLink = {
  /** Offset of the opening `[` (or `!` of an image) */
  start: number;
  end: number;
  image: boolean;
  text: string;
  url: string;
  /** Offset of the URL in the text */
  urlStart: number;
};

const ROLE_OPEN = /\{([A-Za-z0-9_:.+-]+)\}(`+)/y;

function backtickRun(text: string, i: number) {
  let j = i;
  while (text[j] === '`') j++;
  return j - i;
}

/** Find the next run of exactly `n` backticks at or after `from` */
function closingRun(text: string, from: number, n: number) {
  let i = from;
  while (i < text.length) {
    if (text[i] === '`') {
      const run = backtickRun(text, i);
      if (run === n) return i;
      i += run;
    } else {
      i++;
    }
  }
  return -1;
}

type InlineToken =
  | { type: 'role'; role: InlineRole }
  | { type: 'text'; start: number; end: number };

/**
 * Split text into roles and the stretches between them, stepping over code
 * spans and HTML comments
 */
function tokenize(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let textStart = 0;
  let i = 0;
  const pushText = (end: number) => {
    if (end > textStart) tokens.push({ type: 'text', start: textStart, end });
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    const commentEnd = htmlCommentEnd(text, i);
    if (commentEnd >= 0) {
      i = commentEnd;
      continue;
    }
    if (c === '{') {
      ROLE_OPEN.lastIndex = i;
      const match = ROLE_OPEN.exec(text);
      if (match) {
        const ticks = match[2].length;
        const contentStart = i + match[0].length;
        const close = closingRun(text, contentStart, ticks);
        if (close >= 0) {
          pushText(i);
          const end = close + ticks;
          tokens.push({
            type: 'role',
            role: {
              start: i,
              end,
              name: match[1],
              content: text.slice(contentStart, close),
              raw: text.slice(i, end),
            },
          });
          textStart = end;
          i = end;
          continue;
        }
      }
      i++;
      continue;
    }
    if (c === '`') {
      // A code span: everything up to the matching run of backticks is code
      const run = backtickRun(text, i);
      const close = closingRun(text, i + run, run);
      i = close >= 0 ? close + run : i + run;
      continue;
    }
    i++;
  }
  pushText(text.length);
  return tokens;
}

/**
 * Find the roles in a stretch of prose, skipping code spans and HTML comments
 */
export function findRoles(text: string): InlineRole[] {
  return tokenize(text)
    .filter((token): token is { type: 'role'; role: InlineRole } => token.type === 'role')
    .map(({ role }) => role);
}

/**
 * Find inline links `[text](url)` in a stretch of prose, skipping code spans,
 * HTML comments and roles
 *
 * Only the inline form with a URL that has no spaces and no title is found;
 * reference links and autolinks are not links to rewrite.
 */
export function findLinks(text: string): InlineLink[] {
  const links: InlineLink[] = [];
  // Mask code spans, HTML comments and roles so that brackets inside them are not seen
  const chars = text.split('');
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    const commentEnd = htmlCommentEnd(text, i);
    if (commentEnd >= 0) {
      for (let k = i; k < commentEnd; k++) chars[k] = ' ';
      i = commentEnd;
      continue;
    }
    if (text[i] === '`') {
      const run = backtickRun(text, i);
      const close = closingRun(text, i + run, run);
      const end = close >= 0 ? close + run : i + run;
      for (let k = i; k < end; k++) chars[k] = ' ';
      i = end;
      continue;
    }
    i++;
  }
  for (const token of tokenize(text)) {
    if (token.type === 'role') {
      for (let k = token.role.start; k < token.role.end; k++) chars[k] = ' ';
    }
  }
  // Mask maths too, where `[0, 1](x)` is not a link; an escaped dollar
  // (`\$`) is a dollar sign, so it and an escaped backslash are blanked first
  const masked = chars
    .join('')
    .replace(/\\[\\$]/g, '  ')
    .replace(/\$\$[\s\S]*?\$\$|\$[^$]+?\$/g, (math) => ' '.repeat(math.length));
  const pattern = /\]\(([^()\s<>]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked))) {
    const close = match.index;
    // Find the matching opening bracket
    let depth = 0;
    let open = -1;
    for (let k = close - 1; k >= 0; k--) {
      if (masked[k] === ']' && masked[k - 1] !== '\\') depth++;
      if (masked[k] === '[' && masked[k - 1] !== '\\') {
        if (depth === 0) {
          open = k;
          break;
        }
        depth--;
      }
    }
    if (open < 0) continue;
    const image = open > 0 && masked[open - 1] === '!';
    links.push({
      start: image ? open - 1 : open,
      end: close + match[0].length,
      image,
      text: text.slice(open + 1, close),
      url: match[1],
      urlStart: close + 2,
    });
  }
  return links;
}

/**
 * The 0-based line, within a segment, of an offset into its text
 */
export function lineOfOffset(text: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}
