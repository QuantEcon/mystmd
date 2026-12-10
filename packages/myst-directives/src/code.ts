import type { Caption, Container } from 'myst-spec';
import type { Code } from 'myst-spec-ext';
import { nanoid } from 'nanoid';
import yaml from 'js-yaml';
import type { DirectiveData, DirectiveSpec, GenericNode } from 'myst-common';
import { fileError, fileWarn, NotebookCell, RuleId } from 'myst-common';
import type { VFile } from 'vfile';
import { select } from 'unist-util-select';
import { addCommonDirectiveOptions, commonDirectiveOptions } from './utils.js';

function parseEmphasizeLines(
  data: DirectiveData,
  vfile: VFile,
  emphasizeLinesString?: string,
): number[] | undefined {
  const { node } = data;
  if (!emphasizeLinesString) return undefined;

  const result = new Set<number>();

  for (const part of emphasizeLinesString.split(',')) {
    const trimmed = part.trim();

    const rangeMatch = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start <= end) {
        for (let i = start; i <= end; i++) {
          result.add(i);
        }
        continue;
      } else {
        fileWarn(vfile, `Invalid emphasize-lines range "${trimmed}" (start > end)`, {
          node,
          source: 'code-block:options',
          ruleId: RuleId.directiveOptionsCorrect,
        });
        continue;
      }
    }

    if (/^\d+$/.test(trimmed)) {
      result.add(Number(trimmed));
    } else if (trimmed !== '') {
      fileWarn(vfile, `Invalid emphasize-lines value "${trimmed}"`, {
        node,
        source: 'code-block:options',
        ruleId: RuleId.directiveOptionsCorrect,
      });
    }
  }

  if (result.size === 0) return undefined;

  return Array.from(result).sort((a, b) => a - b);
}

/** This function parses both sphinx and RST code-block options */
export function getCodeBlockOptions(
  data: DirectiveData,
  vfile: VFile,
  defaultFilename?: string,
): Pick<Code, 'emphasizeLines' | 'showLineNumbers' | 'startingLineNumber' | 'filename'> {
  const { options, node } = data;
  if (options?.['lineno-start'] != null && options?.['number-lines'] != null) {
    fileWarn(vfile, 'Cannot use both "lineno-start" and "number-lines"', {
      node: select('mystOption[name="number-lines"]', node) ?? node,
      source: 'code-block:options',
      ruleId: RuleId.directiveOptionsCorrect,
    });
  }
  const emphasizeLines = parseEmphasizeLines(
    data,
    vfile,
    options?.['emphasize-lines'] as string | undefined,
  );
  const numberLines = options?.['number-lines'] as number | undefined;
  // Only include this in mdast if it is `true`
  const showLineNumbers =
    options?.linenos || options?.['lineno-start'] || options?.['lineno-match'] || numberLines
      ? true
      : undefined;
  let startingLineNumber: number | undefined =
    numberLines != null && numberLines > 1 ? numberLines : (options?.['lineno-start'] as number);
  if (options?.['lineno-match']) {
    startingLineNumber = 'match' as any;
  } else if (startingLineNumber == null || startingLineNumber <= 1) {
    startingLineNumber = undefined;
  }
  let filename = options?.['filename'] as string | undefined;
  if (filename?.toLowerCase() === 'false') {
    filename = undefined;
  } else if (!filename && defaultFilename) {
    filename = defaultFilename;
  }
  return {
    emphasizeLines,
    showLineNumbers,
    startingLineNumber,
    filename,
  };
}

export const CODE_DIRECTIVE_OPTIONS: DirectiveSpec['options'] = {
  caption: {
    type: 'myst',
    doc: 'A parsed caption for the code block.',
  },
  linenos: {
    type: Boolean,
    doc: 'Show line numbers',
  },
  'lineno-start': {
    type: Number,
    doc: 'Start line numbering from a particular value, default is 1. If present, line numbering is activated.',
  },
  'number-lines': {
    type: Number,
    doc: 'Alternative for "lineno-start", turns on line numbering and can be an integer that is the start of the line numbering.',
  },
  'emphasize-lines': {
    type: String,
    doc: 'Emphasize particular lines (comma-separated numbers which can include ranges), e.g. "3,5,7-9"',
  },
  filename: {
    type: String,
    doc: 'Show the filename in addition to the rendered code. The `include` directive will use the filename by default, to turn off this default set the filename to `false`.',
  },
  // dedent: {
  //   type: Number,
  //   doc: 'Strip indentation characters from the code block',
  // },
  // force: {
  //   type: Boolean,
  //   doc: 'Ignore minor errors on highlighting',
  // },
};

export function parseTags(input: any, vfile: VFile, node: GenericNode): string[] | undefined {
  if (!input) return undefined;
  if (typeof input === 'string' && input.startsWith('[') && input.endsWith(']')) {
    try {
      return parseTags(yaml.load(input) as string[], vfile, node);
    } catch (error) {
      fileError(vfile, 'Could not load tags for code-cell directive', {
        node: select('mystOption[name="tags"]', node) ?? node,
        source: 'code-cell:tags',
        ruleId: RuleId.directiveOptionsCorrect,
      });
      return undefined;
    }
  }
  if (typeof input === 'string') {
    const tags = input
      .split(/[,\s]/)
      .map((t) => t.trim())
      .filter((t) => !!t);
    return tags.length > 0 ? tags : undefined;
  }
  if (!Array.isArray(input)) return undefined;
  // if the options are loaded directly as yaml (or in recursion)
  const tags = input as unknown as string[];
  if (tags && Array.isArray(tags) && tags.every((t) => typeof t === 'string')) {
    if (tags.length > 0) {
      return tags.map((t) => t.trim()).filter((t) => !!t);
    }
  } else if (tags) {
    fileWarn(vfile, 'tags in code-cell directive must be a list of strings', {
      node: select('mystOption[name="tags"]', node) ?? node,
      source: 'code-cell:tags',
      ruleId: RuleId.directiveOptionsCorrect,
    });
    return undefined;
  }
}

export const codeDirective: DirectiveSpec = {
  name: 'code',
  doc: 'A code-block environment with a language as the argument, and options for highlighting, showing line numbers, and an optional filename.',
  alias: ['code-block', 'sourcecode'],
  arg: {
    type: String,
    doc: 'Code language, for example `python` or `typescript`',
  },
  options: {
    ...commonDirectiveOptions('code'),
    ...CODE_DIRECTIVE_OPTIONS,
  },
  body: {
    type: String,
    doc: 'The raw code to display for the code block.',
  },
  run(data, vfile): GenericNode[] {
    const opts = getCodeBlockOptions(data, vfile);
    const code: Code = {
      type: 'code',
      lang: data.arg as string,
      ...opts,
      value: data.body as string,
    };
    if (!data.options?.caption) {
      addCommonDirectiveOptions(data, code);
      return [code];
    }
    const caption: Caption = {
      type: 'caption',
      children: [
        {
          type: 'paragraph',
          children: data.options.caption as any[],
        },
      ],
    };
    const container: Container = {
      type: 'container',
      kind: 'code' as any,
      children: [code as any, caption],
    };
    addCommonDirectiveOptions(data, container);
    return [container];
  },
};

export const codeCellDirective: DirectiveSpec = {
  name: 'code-cell',
  doc: 'An executable code cell',
  arg: {
    type: String,
    doc: 'Language for execution and display, for example `python`. It will default to the language of the notebook or containing markdown file.',
  },
  options: {
    ...commonDirectiveOptions('code-cell'),
    ...CODE_DIRECTIVE_OPTIONS,
    caption: {
      type: 'myst',
      doc: 'A parsed caption for the code output.',
    },
    load: {
      type: String,
      doc: 'A file whose contents become the source of the cell, shown and executed. The path is relative to the page, or to the project root if it starts with `/`.',
    },
    alt: {
      type: String,
      doc: 'Alternative text for the image outputs of the cell.',
    },
    width: {
      type: String,
      doc: 'The width of the image outputs of the cell, in CSS units, for example `50%` or `300px`; a bare number is in pixels.',
    },
    tags: {
      type: String,
      alias: ['tag'],
      doc: 'A comma-separated list of tags to add to the cell, for example, `remove-input` or `hide-cell`.',
    },
  },
  body: {
    type: String,
    doc: 'The code to be executed and displayed.',
  },
  run(data, vfile): GenericNode[] {
    const code: Code = {
      type: 'code',
      lang: data.arg as string,
      executable: true,
      value: (data.body ?? '') as string,
      ...getCodeBlockOptions(data, vfile),
    };
    // YAML `load: ""` and `load:` never reach `data.options`; the directive node still has them
    const rawOptions = (data.node as GenericNode).options as Record<string, unknown> | undefined;
    const loadGiven = data.options?.load !== undefined || rawOptions?.load !== undefined;
    if (loadGiven && !String(data.options?.load ?? '').trim()) {
      fileError(vfile, 'code-cell "load" option names no file', {
        node: data.node,
        ruleId: RuleId.codeCellLoads,
      });
    } else if (data.options?.load) {
      // Read in myst-cli (`loadCodeCellSources`), which has the file system; the
      // position lets an error there point at the cell's line
      (code as GenericNode).load = data.options.load;
      // A copy: a parser that shifts positions in place must not shift this one twice
      const position = (data.node as GenericNode).position;
      if (position) (code as GenericNode).position = structuredClone(position);
      if (code.value.trim()) {
        fileWarn(vfile, 'code-cell has both a body and a "load" file: the file replaces the body', {
          node: data.node,
          ruleId: RuleId.codeCellLoads,
        });
      }
    }
    const outputs = {
      type: 'outputs',
      id: nanoid(),
      children: [],
    };
    const block: GenericNode = {
      type: 'block',
      kind: NotebookCell.code,
      children: [code, outputs],
      data: {},
    };
    addCommonDirectiveOptions(data, block);

    if (data.options?.caption) {
      // This is changed into a figure/container with a caption in `blockToFigureTransform`
      // This can also be added using the `#| caption:` metadata in the code directly
      block.data.caption = [{ type: 'paragraph', children: data.options.caption }];
    }

    // These reach the cell's outputs node in `propagateBlockDataToCode`, as the
    // same keys in a notebook cell's metadata (or `#| alt:`) do
    if (data.options?.alt) block.data.alt = data.options.alt;
    if (data.options?.width) block.data.width = data.options.width;

    const tags = parseTags(data.options?.tags, vfile, data.node);
    if (tags) block.data.tags = tags;

    return [block];
  },
};
