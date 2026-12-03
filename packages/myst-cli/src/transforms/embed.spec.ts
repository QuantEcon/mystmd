import { describe, expect, it } from 'vitest';
import { VFile } from 'vfile';
import { selectAll } from 'unist-util-select';
import type { GenericNode, GenericParent } from 'myst-common';
import type { IReferenceStateResolver } from 'myst-transforms';
import { Session } from '../session';
import { castSession } from '../session/cache';
import { embedTransform } from './embed';
import { transformOutputsToCache } from './outputs';

// A real-sized image: far longer than the content minify leaves inline
const IMAGE = 'iVBORw0KGgo'.padEnd(40000, 'A');

function cell(
  identifier: string,
  visibility: { block?: string; code?: string; outputs?: string } = {},
): GenericNode {
  return {
    type: 'block',
    kind: 'notebook-code',
    identifier,
    label: identifier,
    visibility: visibility.block ?? 'show',
    children: [
      {
        type: 'code',
        lang: 'python',
        executable: true,
        value: 'fig',
        visibility: visibility.code ?? 'show',
      },
      {
        type: 'outputs',
        identifier: `${identifier}-outputs`,
        visibility: visibility.outputs ?? 'show',
        children: [
          {
            type: 'output',
            identifier: `${identifier}-outputs-0`,
            jupyter_data: {
              output_type: 'display_data',
              metadata: {},
              data: { 'image/png': IMAGE, 'text/plain': '<Figure>' },
            },
          },
        ],
      },
    ],
  };
}

/** A single-page resolver that finds every target in `filePath` */
function resolverFor(filePath: string) {
  return {
    vfile: new VFile(),
    resolveStateProvider: () => ({
      filePath,
      getFileTarget: () => undefined,
    }),
  } as unknown as IReferenceStateResolver;
}

/**
 * Embed `label` from a notebook into a page, on a single page, and return the
 * embedded nodes, the notebook and the session
 *
 * The notebook's outputs are minified first, as its own page minifies them,
 * unless `minify` is false.
 */
async function embed(
  source: GenericNode[],
  embedNode: GenericNode,
  opts: { minify?: boolean } = {},
) {
  const session = new Session();
  const notebook = { type: 'root', children: source } as GenericParent;
  if (opts.minify ?? true) await transformOutputsToCache(session, notebook, 'notebook' as any);
  castSession(session).$setMdast('notebook.ipynb', { post: { mdast: notebook } } as any);
  const page = { type: 'root', children: [embedNode] } as GenericParent;
  await embedTransform(session, page, 'page.md', [], resolverFor('notebook.ipynb'));
  return { page, notebook, cache: castSession(session).$outputs };
}

/** Run the embeds of a page whose targets are on the page itself */
async function embedOnPage(children: GenericNode[]) {
  const session = new Session();
  const page = { type: 'root', children } as GenericParent;
  await transformOutputsToCache(session, page, 'notebook' as any);
  castSession(session).$setMdast('page.md', { post: { mdast: page } } as any);
  await embedTransform(session, page, 'page.md', [], resolverFor('page.md'));
  return { page, cache: castSession(session).$outputs };
}

function outputsOf(tree: GenericNode) {
  return selectAll('outputs', tree) as GenericNode[];
}

describe('embedTransform', () => {
  it('shows the removed output of an embedded cell, minified to be written', async () => {
    const { page, notebook, cache } = await embed([cell('my-cell', { outputs: 'remove' })], {
      type: 'embed',
      source: { label: 'my-cell' },
      'remove-input': true,
    });
    const [outputs] = outputsOf(page);
    expect(outputs.visibility).toBe('show');
    const { hash } = outputs.children?.[0].jupyter_data.data['image/png'];
    expect(hash).toBeTruthy();
    expect(cache[hash]).toBeDefined();
    // The notebook keeps its output removed, and not minified
    const [source] = outputsOf(notebook);
    expect(source.visibility).toBe('remove');
    expect(source.children?.[0].jupyter_data.data['image/png']).toBe(IMAGE);
  });

  it('leaves removed code removed', async () => {
    const { page } = await embed([cell('my-cell', { code: 'remove', outputs: 'remove' })], {
      type: 'embed',
      source: { label: 'my-cell' },
    });
    const [code] = selectAll('code', page) as GenericNode[];
    expect(code.visibility).toBe('remove');
    expect(outputsOf(page)[0].visibility).toBe('show');
  });

  it('shows the output of a removed cell, as before', async () => {
    const { page } = await embed([cell('my-cell', { block: 'remove' })], {
      type: 'embed',
      source: { label: 'my-cell' },
      'remove-input': true,
    });
    expect(outputsOf(page)[0].visibility).toBe('show');
  });

  it('unfolds a hidden output, leaving it hidden on its own page', async () => {
    const { page, notebook } = await embed([cell('my-cell', { outputs: 'hide' })], {
      type: 'embed',
      source: { label: 'my-cell' },
    });
    expect(outputsOf(page)[0].visibility).toBe('show');
    expect(outputsOf(notebook)[0].visibility).toBe('hide');
  });

  it('drops the output when the embed itself removes it', async () => {
    const { page, cache } = await embed([cell('my-cell', { outputs: 'remove' })], {
      type: 'embed',
      source: { label: 'my-cell' },
      'remove-output': true,
    });
    expect(selectAll('output', page)).toEqual([]);
    expect(Object.keys(cache)).toEqual([]);
  });

  it('embeds a section as it is', async () => {
    const { page, cache } = await embed(
      [
        { type: 'heading', depth: 2, identifier: 'my-section', children: [] },
        cell('my-cell', { outputs: 'remove' }),
        cell('other-cell', { outputs: 'hide' }),
      ],
      { type: 'embed', source: { label: 'my-section' } },
    );
    expect(outputsOf(page).map((outputs) => outputs.visibility)).toEqual(['remove', 'hide']);
    // The removed output is not minified for the page that embeds it
    const [removed] = selectAll('output', outputsOf(page)[0]) as GenericNode[];
    expect(removed.jupyter_data.data['image/png']).toBe(IMAGE);
    expect(Object.keys(cache).length).toBe(1);
  });

  it('shows a removed output embedded by its own identifier, minified to be written', async () => {
    const { page, notebook, cache } = await embed([cell('my-cell', { outputs: 'remove' })], {
      type: 'embed',
      source: { label: 'my-cell-outputs-0' },
    });
    const [output] = selectAll('output', page) as GenericNode[];
    const { hash } = output.jupyter_data.data['image/png'];
    expect(hash).toBeTruthy();
    expect(cache[hash]).toBeDefined();
    const [source] = selectAll('output', notebook) as GenericNode[];
    expect(source.jupyter_data.data['image/png']).toBe(IMAGE);
  });

  it('leaves a shown output embedded by its own identifier as its page minified it', async () => {
    const { page, notebook } = await embed([cell('my-cell')], {
      type: 'embed',
      source: { label: 'my-cell-outputs-0' },
    });
    const [output] = selectAll('output', page) as GenericNode[];
    const [source] = selectAll('output', notebook) as GenericNode[];
    expect(source.jupyter_data.data['image/png'].hash).toBeTruthy();
    expect(output.jupyter_data).toEqual(source.jupyter_data);
  });

  it('minifies an output that says show while its data is still raw', async () => {
    // A page shows the outputs of its embed before it minifies them, so another
    // page that copies that embed in between finds `show` over raw data
    const { page, cache } = await embed(
      [cell('my-cell')],
      { type: 'embed', source: { label: 'my-cell' } },
      { minify: false },
    );
    const [output] = selectAll('output', page) as GenericNode[];
    const { hash } = output.jupyter_data.data['image/png'];
    expect(hash).toBeTruthy();
    expect(cache[hash]).toBeDefined();
  });

  it('minifies a removed output embedded by identifier in an embed that is copied', async () => {
    const { page } = await embedOnPage([
      cell('my-cell', { outputs: 'remove' }),
      {
        type: 'container',
        kind: 'figure',
        identifier: 'my-figure',
        label: 'my-figure',
        children: [{ type: 'embed', source: { label: 'my-cell-outputs-0' } }],
      },
      { type: 'embed', source: { label: 'my-figure' } },
    ]);
    const [output] = selectAll('output', page.children[2]) as GenericNode[];
    expect(output.jupyter_data.data['image/png'].hash).toBeTruthy();
  });

  it('fills in an embed before a later embed on the page copies it', async () => {
    const { page } = await embedOnPage([
      cell('my-cell', { outputs: 'remove' }),
      {
        type: 'container',
        kind: 'figure',
        identifier: 'my-figure',
        label: 'my-figure',
        children: [{ type: 'embed', source: { label: 'my-cell' }, 'remove-input': true }],
      },
      { type: 'embed', source: { label: 'my-figure' } },
    ]);
    const later = page.children[2];
    const [outputs] = outputsOf(later);
    expect(outputs.visibility).toBe('show');
    expect(outputs.children?.[0].jupyter_data.data['image/png'].hash).toBeTruthy();
  });
});
