import { describe, expect, test } from 'vitest';
import type { GenericNode } from 'myst-common';
import { writeMd } from 'myst-to-md';
import { VFile } from 'vfile';
import { selectAll } from 'unist-util-select';
import { embedImages } from '../src/images';
import { writeIpynb } from '../src';

const PNG = { mime: 'image/png', data: 'AAAA' };
const SVG = { mime: 'image/svg+xml', data: 'PHN2Zz4=' };

/** A cell's tree holding one paragraph of the given inline nodes */
function cell(...children: GenericNode[]): GenericNode {
  return { type: 'root', children: [{ type: 'paragraph', children }] };
}

function image(url: string, extra: Record<string, any> = {}): GenericNode {
  return { type: 'image', url, ...extra };
}

/** A figure holding the given image, with a caption of `Cap` and any inline nodes */
function figure(main: GenericNode, ...caption: GenericNode[]): GenericNode {
  const text = { type: 'text', value: caption.length ? 'Cap ' : 'Cap' };
  return {
    type: 'root',
    children: [
      {
        type: 'container',
        kind: 'figure',
        label: 'fig-a',
        children: [
          main,
          { type: 'caption', children: [{ type: 'paragraph', children: [text, ...caption] }] },
        ],
      },
    ],
  };
}

function md(tree: GenericNode): string {
  return (writeMd(new VFile(), tree as any).result as string).trim();
}

describe('embedImages: attachment', () => {
  test('points an image at an attachment named after its file', () => {
    const tree = cell(image('/_static/img/chart.png', { alt: 'Chart' }));
    const attachments = embedImages(tree, 'attachment', { '/_static/img/chart.png': PNG });
    expect(md(tree)).toBe('![Chart](attachment:chart.png)');
    expect(attachments).toEqual({ 'chart.png': { 'image/png': 'AAAA' } });
  });

  test('keeps names unique with a counter before the extension', () => {
    const tree = cell(image('/dir1/img.png'), image('/dir2/img.png'));
    const attachments = embedImages(tree, 'attachment', {
      '/dir1/img.png': PNG,
      '/dir2/img.png': { mime: 'image/png', data: 'BBBB' },
    });
    expect(md(tree)).toBe('![](attachment:img.png)![](attachment:img_1.png)');
    expect(attachments).toEqual({
      'img.png': { 'image/png': 'AAAA' },
      'img_1.png': { 'image/png': 'BBBB' },
    });
  });

  test('keeps the image title and alt text', () => {
    const tree = cell(image('a.png', { alt: 'alt [text]', title: 'The "best" plot' }));
    embedImages(tree, 'attachment', { 'a.png': PNG });
    expect(md(tree)).toBe('![alt \\[text\\]](attachment:a.png "The \\"best\\" plot")');
  });

  test('names the attachment from the decoded file name of a percent-encoded path', () => {
    const tree = cell(image('fig/my%20plot%20(1).png'));
    const attachments = embedImages(tree, 'attachment', { 'fig/my%20plot%20(1).png': PNG });
    expect(attachments).toEqual({ 'my_plot_1_.png': { 'image/png': 'AAAA' } });
  });

  test('names a non-ASCII file name with `_`, as nbconvert looks up the encoded name', () => {
    const tree = cell(image('fig/caf%C3%A9.png'));
    expect(embedImages(tree, 'attachment', { 'fig/caf%C3%A9.png': PNG })).toEqual({
      'caf_.png': { 'image/png': 'AAAA' },
    });
  });

  test('names a percent-encoded unmatched parenthesis with `_`', () => {
    const tree = cell(image('fig/plot%29.png'));
    embedImages(tree, 'attachment', { 'fig/plot%29.png': PNG });
    expect(md(tree)).toBe('![](attachment:plot_.png)');
  });

  test('names a file name that is not valid percent-encoding', () => {
    const tree = cell(image('fig/100%.png'));
    embedImages(tree, 'attachment', { 'fig/100%.png': PNG });
    expect(md(tree)).toBe('![](attachment:100_.png)');
  });

  test('keeps attachment names unique when a space makes two names equal', () => {
    const tree = cell(image('dir/my plot.png'), image('dir/my_plot.png'));
    const attachments = embedImages(tree, 'attachment', {
      'dir/my plot.png': PNG,
      'dir/my_plot.png': { mime: 'image/png', data: 'BBBB' },
    });
    expect(Object.keys(attachments ?? {})).toEqual(['my_plot.png', 'my_plot_1.png']);
  });

  test("names an attachment after the image file's name when it is given", () => {
    const tree = cell(image('./files/my_plot-0123abcd.png'));
    const attachments = embedImages(tree, 'attachment', {
      './files/my_plot-0123abcd.png': { ...PNG, name: 'my plot.png' },
    });
    expect(md(tree)).toBe('![](attachment:my_plot.png)');
    expect(attachments).toEqual({ 'my_plot.png': { 'image/png': 'AAAA' } });
  });

  test('embeds a path with `&` or `\\`, which the Markdown writer escapes', () => {
    const tree = cell(image('fig/a&b.png'), image('fig/c\\d.png'));
    const attachments = embedImages(tree, 'attachment', {
      'fig/a&b.png': PNG,
      'fig/c\\d.png': PNG,
    });
    expect(md(tree)).toBe('![](attachment:a_b.png)![](attachment:c_d.png)');
    expect(Object.keys(attachments ?? {})).toEqual(['a_b.png', 'c_d.png']);
  });

  test('leaves image syntax shown in code alone', () => {
    const tree: GenericNode = {
      type: 'root',
      children: [
        { type: 'paragraph', children: [{ type: 'inlineCode', value: '![x](plot.png)' }] },
        { type: 'code', value: '![y](plot.png)' },
        { type: 'paragraph', children: [image('plot.png')] },
      ],
    };
    const attachments = embedImages(tree, 'attachment', { 'plot.png': PNG });
    expect(md(tree)).toBe(
      '`![x](plot.png)`\n\n```\n![y](plot.png)\n```\n\n![](attachment:plot.png)',
    );
    expect(attachments).toEqual({ 'plot.png': { 'image/png': 'AAAA' } });
  });

  test('leaves an image written as a directive with its url', () => {
    const tree = cell(image('plot.png', { width: '50%' }));
    expect(embedImages(tree, 'attachment', { 'plot.png': PNG })).toBeUndefined();
    expect(tree.children[0].children[0].url).toBe('plot.png');
  });

  test("attaches an image in a figure's caption, but not the figure's own image", () => {
    const tree = figure({ type: 'image', url: 'fig.png' }, image('cap.png'));
    const attachments = embedImages(tree, 'attachment', { 'fig.png': PNG, 'cap.png': PNG });
    expect(md(tree)).toBe(':::{figure} fig.png\n:name: fig-a\n\nCap ![](attachment:cap.png)\n:::');
    expect(Object.keys(attachments ?? {})).toEqual(['cap.png']);
  });

  test("leaves a figure's image without directive keys with its url", () => {
    const tree = figure({ type: 'image', url: 'fig.png' });
    expect(embedImages(tree, 'attachment', { 'fig.png': PNG })).toBeUndefined();
  });

  test("doesn't attach a figure's argument that is also in its caption", () => {
    // A figure with no image of its own is written with its caption's first image
    const tree: GenericNode = {
      type: 'root',
      children: [
        {
          type: 'container',
          kind: 'figure',
          children: [
            { type: 'caption', children: [{ type: 'paragraph', children: [image('cap.png')] }] },
          ],
        },
      ],
    };
    expect(embedImages(tree, 'attachment', { 'cap.png': PNG })).toBeUndefined();
  });

  test("attaches an image in a figure's legend", () => {
    const tree = figure({ type: 'image', url: 'fig.png' });
    tree.children?.[0].children?.push({
      type: 'legend',
      children: [{ type: 'paragraph', children: [image('leg.png')] }],
    });
    const attachments = embedImages(tree, 'attachment', { 'fig.png': PNG, 'leg.png': PNG });
    expect(Object.keys(attachments ?? {})).toEqual(['leg.png']);
    expect(md(tree)).toContain('![](attachment:leg.png)');
  });

  test('attaches no image in a block that is removed or hidden', () => {
    const para = (url: string) => ({ type: 'paragraph', children: [image(url)] });
    const tree: GenericNode = {
      type: 'root',
      children: [
        para('a.png'),
        { type: 'block', visibility: 'remove', children: [para('b.png')] },
        { type: 'block', visibility: 'hide', children: [para('c.png')] },
      ],
    };
    const data = { 'a.png': PNG, 'b.png': PNG, 'c.png': PNG };
    expect(Object.keys(embedImages(tree, 'attachment', data) ?? {})).toEqual(['a.png']);
  });

  test('attaches no image that the Markdown writer leaves out', () => {
    const para = (url: string) => ({ type: 'paragraph', children: [image(url)] });
    const tree: GenericNode = {
      type: 'root',
      children: [
        { type: 'mystDirective', name: 'x', children: [para('c.png')] },
        {
          type: 'paragraph',
          children: [{ type: 'mystRole', name: 'x', value: 'v', children: [image('d.png')] }],
        },
        { type: 'math', value: 'x', children: [image('e.png')] },
        { type: 'mermaid', value: 'x', children: [image('f.png')] },
        {
          type: 'iframe',
          src: 'https://example.org',
          children: [{ type: 'image', url: 'placeholder.png', placeholder: true }],
        },
        {
          type: 'embed',
          label: 'para',
          children: [{ type: 'paragraph', children: [image('a.png')] }],
        },
        {
          type: 'include',
          file: 'x.md',
          children: [{ type: 'paragraph', children: [image('b.png')] }],
        },
        {
          type: 'container',
          kind: 'figure',
          children: [
            { type: 'container', kind: 'figure', children: [{ type: 'image', url: 'sub1.png' }] },
            { type: 'container', kind: 'figure', children: [{ type: 'image', url: 'sub2.png' }] },
          ],
        },
      ],
    };
    const data = Object.fromEntries(
      ['c', 'd', 'e', 'f', 'placeholder', 'a', 'b', 'sub1', 'sub2'].map((name) => [
        `${name}.png`,
        PNG,
      ]),
    );
    expect(embedImages(tree, 'attachment', data)).toBeUndefined();
    // Only the first subfigure's image is written, as the figure's argument
    embedImages(tree, 'inline', data);
    const urls = (selectAll('image', tree) as GenericNode[]).map((node) => node.url);
    expect(urls).toEqual([
      'c.png',
      'd.png',
      'e.png',
      'f.png',
      'placeholder.png',
      'a.png',
      'b.png',
      'data:image/png;base64,AAAA',
      'sub2.png',
    ]);
  });

  test('leaves images without data, and returns no attachments', () => {
    const tree = cell(image('https://example.org/a.png'), image('other.png'));
    expect(embedImages(tree, 'attachment', { 'plot.png': PNG })).toBeUndefined();
    expect(embedImages(tree, 'attachment', {})).toBeUndefined();
    expect(md(tree)).toBe('![](https://example.org/a.png)![](other.png)');
  });
});

describe('embedImages: inline', () => {
  test('writes a PNG as a Markdown image with a data: url', () => {
    const tree = cell(image('./files/plot-ab.png', { alt: 'A plot', title: 'T' }));
    expect(embedImages(tree, 'inline', { './files/plot-ab.png': PNG })).toBeUndefined();
    expect(md(tree)).toBe('![A plot](data:image/png;base64,AAAA "T")');
  });

  test('writes an SVG as an HTML img, with its alt text and title escaped', () => {
    const tree = cell(image('fig.svg', { alt: 'a <b> & "c"', title: "it's" }));
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe(
      `<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="a &lt;b&gt; &amp; &quot;c&quot;" title="it's">`,
    );
  });

  test('writes an SVG without alt text with an empty alt, as Markdown images have', () => {
    const tree = cell(image('fig.svg'));
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe('<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="">');
  });

  test("escapes `|` in an SVG's alt text, which would end a table cell", () => {
    const tree = cell(image('fig.svg', { alt: 'x | y' }));
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe('<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="x &#124; y">');
  });

  test('puts the text after an SVG on its line, so the line opens no HTML block', () => {
    const tree = cell(
      image('fig.svg', { alt: 'D' }),
      {
        type: 'text',
        value: '\nThe diagram shows ',
      },
      { type: 'strong', children: [{ type: 'text', value: 'this' }] },
    );
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe(
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="D"> The diagram shows **this**',
    );
  });

  test("gives a figure's image without directive keys the data: url, SVG included", () => {
    const tree = figure({ type: 'image', url: 'fig.svg' });
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe(
      ':::{figure} data:image/svg+xml;base64,PHN2Zz4=\n:name: fig-a\n\nCap\n:::',
    );
  });

  test("writes an SVG in a figure's caption as an HTML img, not as the figure's argument", () => {
    const tree = figure({ type: 'image', url: 'fig.png' }, image('cap.svg'));
    embedImages(tree, 'inline', { 'fig.png': PNG, 'cap.svg': SVG });
    expect(md(tree)).toBe(
      ':::{figure} data:image/png;base64,AAAA\n:name: fig-a\n\nCap <img src="data:image/svg+xml;base64,PHN2Zz4=" alt="">\n:::',
    );
  });

  test('gives an image written as an {image} directive the data: url, SVG included', () => {
    const tree = cell(image('fig.svg', { class: 'x', alt: 'A' }));
    embedImages(tree, 'inline', { 'fig.svg': SVG });
    expect(md(tree)).toBe('```{image} data:image/svg+xml;base64,PHN2Zz4=\n:class: x\n:alt: A\n```');
  });

  test("gives a figure's image the data: url, which the {figure} directive is written with", () => {
    const tree: GenericNode = {
      type: 'root',
      children: [
        {
          type: 'container',
          kind: 'figure',
          label: 'fig-a',
          children: [
            { type: 'image', url: 'fig.png', urlSource: 'fig.png' },
            {
              type: 'caption',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Cap' }] }],
            },
          ],
        },
      ],
    };
    embedImages(tree, 'inline', { 'fig.png': PNG });
    expect(md(tree)).toBe(':::{figure} data:image/png;base64,AAAA\n:name: fig-a\n\nCap\n:::');
  });

  test("leaves a file that isn't an image, such as a PDF or a video, with its url", () => {
    const tree = cell(image('doc.pdf'), image('clip.mp4'), image('plot.png'));
    embedImages(tree, 'inline', {
      'doc.pdf': { mime: 'application/pdf', data: 'JVBE' },
      'clip.mp4': { mime: 'video/mp4', data: 'AAAA' },
      'plot.png': PNG,
    });
    expect(md(tree)).toBe('![](doc.pdf)![](clip.mp4)![](data:image/png;base64,AAAA)');
  });

  test("gives a figure's placeholder the data: url, as the directive's option", () => {
    const tree = figure({ type: 'image', url: 'fig.png' });
    tree.children?.[0].children?.splice(1, 0, { type: 'image', url: 'ph.png', placeholder: true });
    embedImages(tree, 'inline', { 'fig.png': PNG, 'ph.png': PNG });
    expect(md(tree)).toBe(
      ':::{figure} data:image/png;base64,AAAA\n:name: fig-a\n:placeholder: data:image/png;base64,AAAA\n\nCap\n:::',
    );
  });

  test("finds a figure's own image after its placeholder", () => {
    const tree = figure({ type: 'image', url: 'fig.png' });
    tree.children?.[0].children?.unshift({ type: 'image', url: 'ph.png', placeholder: true });
    embedImages(tree, 'inline', { 'fig.png': PNG, 'ph.png': { mime: 'image/png', data: 'BBBB' } });
    expect(md(tree)).toBe(
      ':::{figure} data:image/png;base64,AAAA\n:name: fig-a\n:placeholder: data:image/png;base64,BBBB\n\nCap\n:::',
    );
  });

  test('leaves images without data as they are', () => {
    const tree = cell(image('https://example.org/a.png'), image('data:image/gif;base64,R0'));
    embedImages(tree, 'inline', { 'plot.png': PNG });
    expect(md(tree)).toBe('![](https://example.org/a.png)![](data:image/gif;base64,R0)');
  });
});

describe('writeIpynb: images', () => {
  /** A one-cell page, as myst-cli gives it, whose image has directive keys set to undefined */
  const page = () => ({
    type: 'root',
    children: [
      {
        type: 'block',
        children: [{ type: 'image', url: 'plot.png', alt: 'A plot', width: undefined }],
      },
    ],
  });

  test('myst keeps writing an image with an undefined width as a directive', () => {
    const tree = page();
    const file = writeIpynb(new VFile(), tree as any, undefined, {
      images: 'inline',
      imageData: { 'plot.png': PNG },
    });
    expect(JSON.parse(file.result as string).cells[0].source).toEqual([
      '```{image} data:image/png;base64,AAAA\n',
      ':alt: A plot\n',
      '```',
    ]);
    // The caller's tree is left as it was
    expect(tree.children[0].children[0].url).toBe('plot.png');
  });

  test('myst attachment mode leaves such an image with its url', () => {
    const file = writeIpynb(new VFile(), page() as any, undefined, {
      images: 'attachment',
      imageData: { 'plot.png': PNG },
    });
    const cell = JSON.parse(file.result as string).cells[0];
    expect(cell.source[0]).toBe('```{image} plot.png\n');
    expect(cell.attachments).toBeUndefined();
  });
});
