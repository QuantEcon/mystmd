import { describe, expect, test } from 'vitest';
import { VFile } from 'vfile';
import { writeMd } from '../src';

/** The urls `writeMd` reports for a tree of the given nodes */
function imageUrls(...children: any[]) {
  const urls: string[] = [];
  writeMd(new VFile(), { type: 'root', children } as any, undefined, {
    onImageUrl: (url) => urls.push(url),
  });
  // A handler also runs to peek at the next node, so urls repeat and come in no set order
  return [...new Set(urls)].sort();
}

const image = (url: string, extra?: Record<string, any>) => ({ type: 'image', url, ...extra });
const paragraph = (...children: any[]) => ({ type: 'paragraph', children });

describe('onImageUrl', () => {
  test('is given each url before any escaping, of an image or an image directive', () => {
    expect(imageUrls(paragraph(image('made(1).png')), image('a&b.png', { width: '50px' }))).toEqual(
      ['a&b.png', 'made(1).png'],
    );
  });

  test("is given a figure's urlSource and its placeholder's, and its caption's images", () => {
    const figure = {
      type: 'container',
      kind: 'figure',
      children: [
        image('main-url.png', { urlSource: 'main.png' }),
        image('still.png', { placeholder: true }),
        { type: 'caption', children: [paragraph(image('caption.png'))] },
      ],
    };
    expect(imageUrls(figure)).toEqual(['caption.png', 'main.png', 'still.png']);
  });

  test('is given the images of table cells', () => {
    const table = {
      type: 'table',
      children: [
        { type: 'tableRow', children: [{ type: 'tableCell', children: [image('cell.png')] }] },
      ],
    };
    expect(imageUrls(table)).toEqual(['cell.png']);
  });

  test('is not given the url of an image that is not written', () => {
    expect(
      imageUrls(
        { type: 'block', visibility: 'hide', children: [paragraph(image('hidden.png'))] },
        { type: 'block', visibility: 'remove', children: [paragraph(image('removed.png'))] },
        { type: 'iframe', src: 'https://example.com', children: [image('iframe.png')] },
        { type: 'div', children: [paragraph(image('unsupported.png'))] },
        { type: 'code', value: '![](code.png)' },
      ),
    ).toEqual([]);
  });
});
