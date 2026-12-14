import { describe, expect, test } from 'vitest';
import { embedImagesAsAttachments } from '../src/attachments';

describe('embedImagesAsAttachments', () => {
  test('replaces image URL with attachment reference', () => {
    const md = '![Chart](/_static/img/chart.png)';
    const imageData = {
      '/_static/img/chart.png': { mime: 'image/png', data: 'base64data' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Chart](attachment:chart.png)');
    expect(result.attachments).toEqual({
      'chart.png': { 'image/png': 'base64data' },
    });
  });

  test('handles multiple images', () => {
    const md = '![A](/_static/a.png)\n\n![B](/_static/b.jpg)';
    const imageData = {
      '/_static/a.png': { mime: 'image/png', data: 'AAAA' },
      '/_static/b.jpg': { mime: 'image/jpeg', data: 'BBBB' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](attachment:a.png)\n\n![B](attachment:b.jpg)');
    expect(result.attachments).toEqual({
      'a.png': { 'image/png': 'AAAA' },
      'b.jpg': { 'image/jpeg': 'BBBB' },
    });
  });

  test('deduplicates same-basename images with counter suffix', () => {
    const md = '![A](/dir1/img.png)\n\n![B](/dir2/img.png)';
    const imageData = {
      '/dir1/img.png': { mime: 'image/png', data: 'AAAA' },
      '/dir2/img.png': { mime: 'image/png', data: 'BBBB' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](attachment:img.png)\n\n![B](attachment:img_1.png)');
    expect(result.attachments).toEqual({
      'img.png': { 'image/png': 'AAAA' },
      'img_1.png': { 'image/png': 'BBBB' },
    });
  });

  test('preserves an optional image title', () => {
    const md = '![Chart](/_static/chart.png "My chart title")';
    const imageData = {
      '/_static/chart.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Chart](attachment:chart.png "My chart title")');
    expect(result.attachments).toEqual({
      'chart.png': { 'image/png': 'AAAA' },
    });
  });

  test('skips images not in imageData', () => {
    const md = '![A](/a.png)\n\n![B](/b.png)';
    const imageData = {
      '/a.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](attachment:a.png)\n\n![B](/b.png)');
    expect(result.attachments).toEqual({
      'a.png': { 'image/png': 'AAAA' },
    });
  });

  test('returns no attachments when imageData is empty', () => {
    const md = '![A](/a.png)';
    const result = embedImagesAsAttachments(md, {});
    expect(result.md).toBe('![A](/a.png)');
    expect(result.attachments).toBeUndefined();
  });

  test('returns no attachments when no images match', () => {
    const md = '![A](/a.png)';
    const imageData = {
      '/other.png': { mime: 'image/png', data: 'XXXX' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](/a.png)');
    expect(result.attachments).toBeUndefined();
  });

  test('handles image with no alt text', () => {
    const md = '![](/_static/chart.png)';
    const imageData = {
      '/_static/chart.png': { mime: 'image/png', data: 'DATA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![](attachment:chart.png)');
    expect(result.attachments).toEqual({
      'chart.png': { 'image/png': 'DATA' },
    });
  });

  test('handles escaped parentheses in URL', () => {
    const md = '![Chart](/_static/img\\(1\\).png)';
    const imageData = {
      '/_static/img(1).png': { mime: 'image/png', data: 'base64data' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    // Parentheses become `_`, like any character outside the safe set.
    expect(result.md).toBe('![Chart](attachment:img_1_.png)');
    expect(result.attachments).toEqual({
      'img_1_.png': { 'image/png': 'base64data' },
    });
  });

  test('embeds an image whose path has a space, written in angle brackets', () => {
    const md = '![Plot](<fig/my plot.png>)';
    const imageData = {
      'fig/my plot.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    // The space becomes `_`: a raw url can't hold whitespace.
    expect(result.md).toBe('![Plot](attachment:my_plot.png)');
    expect(result.attachments).toEqual({
      'my_plot.png': { 'image/png': 'AAAA' },
    });
  });

  test('embeds an angle-bracketed path with a title and parentheses', () => {
    const md = '![Plot](<fig/my (plot).png> "A plot")';
    const imageData = {
      'fig/my (plot).png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:my_plot_.png "A plot")');
    expect(result.attachments).toEqual({
      'my_plot_.png': { 'image/png': 'AAAA' },
    });
  });

  test('unescapes angle brackets in an angle-bracketed path', () => {
    const md = '![Plot](<fig/a b\\<c\\>.png>)';
    const imageData = {
      'fig/a b<c>.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:a_b_c_.png)');
    expect(result.attachments).toEqual({
      'a_b_c_.png': { 'image/png': 'AAAA' },
    });
  });

  test('embeds an image whose title has escaped double quotes', () => {
    const md = '![Plot](fig/plot.png "The \\"best\\" plot")';
    const imageData = {
      'fig/plot.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:plot.png "The \\"best\\" plot")');
    expect(result.attachments).toEqual({
      'plot.png': { 'image/png': 'AAAA' },
    });
  });

  test('embeds an image with both a spaced path and a quoted title', () => {
    const md = '![Plot](<fig/my plot.png> "The \\"best\\" plot")';
    const imageData = {
      'fig/my plot.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:my_plot.png "The \\"best\\" plot")');
    expect(result.attachments).toEqual({
      'my_plot.png': { 'image/png': 'AAAA' },
    });
  });

  test('leaves an angle-bracketed image not in imageData untouched', () => {
    const md = '![A](<fig/my a.png>) and ![B](<fig/my b.png> "t")';
    const imageData = {
      'fig/my b.png': { mime: 'image/png', data: 'BBBB' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    // The first image is left as written, and doesn't take in the second.
    expect(result.md).toBe('![A](<fig/my a.png>) and ![B](attachment:my_b.png "t")');
    expect(result.attachments).toEqual({
      'my_b.png': { 'image/png': 'BBBB' },
    });
  });

  test('names the attachment from the decoded file name of a percent-encoded path', () => {
    const md = '![Plot](fig/my%20plot%20\\(1\\).png "A plot")';
    const imageData = {
      'fig/my%20plot%20(1).png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:my_plot_1_.png "A plot")');
    expect(result.attachments).toEqual({
      'my_plot_1_.png': { 'image/png': 'AAAA' },
    });
  });

  test('names a non-ASCII file name with `_`, as nbconvert looks up the encoded name', () => {
    const md = '![Plot](fig/caf%C3%A9.png)';
    const imageData = {
      'fig/caf%C3%A9.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:caf_.png)');
    expect(result.attachments).toEqual({
      'caf_.png': { 'image/png': 'AAAA' },
    });
  });

  test('names a percent-encoded unmatched parenthesis with `_`', () => {
    const md = '![Plot](fig/plot%29.png)';
    const imageData = {
      'fig/plot%29.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    // A raw `)` would end the url: `![Plot](attachment:plot).png)`.
    expect(result.md).toBe('![Plot](attachment:plot_.png)');
    expect(result.attachments).toEqual({
      'plot_.png': { 'image/png': 'AAAA' },
    });
  });

  test('names a file name that is not valid percent-encoding', () => {
    const md = '![Plot](fig/100%.png)';
    const imageData = {
      'fig/100%.png': { mime: 'image/png', data: 'AAAA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![Plot](attachment:100_.png)');
  });

  test('keeps attachment names unique when a space makes two names equal', () => {
    const md = '![A](<dir/my plot.png>)\n\n![B](dir/my_plot.png)';
    const imageData = {
      'dir/my plot.png': { mime: 'image/png', data: 'AAAA' },
      'dir/my_plot.png': { mime: 'image/png', data: 'BBBB' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](attachment:my_plot.png)\n\n![B](attachment:my_plot_1.png)');
    expect(result.attachments).toEqual({
      'my_plot.png': { 'image/png': 'AAAA' },
      'my_plot_1.png': { 'image/png': 'BBBB' },
    });
  });

  test('handles escaped brackets in alt text', () => {
    const md = '![alt \\[text\\]](/_static/chart.png)';
    const imageData = {
      '/_static/chart.png': { mime: 'image/png', data: 'DATA' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![alt \\[text\\]](attachment:chart.png)');
    expect(result.attachments).toEqual({
      'chart.png': { 'image/png': 'DATA' },
    });
  });

  test("names an attachment after the image file's name when it is given", () => {
    const md = '![A](./files/my_plot-0123abcd.png)';
    const imageData = {
      './files/my_plot-0123abcd.png': { mime: 'image/png', data: 'AAAA', name: 'my plot.png' },
    };
    const result = embedImagesAsAttachments(md, imageData);
    expect(result.md).toBe('![A](attachment:my_plot.png)');
    expect(result.attachments).toEqual({ 'my_plot.png': { 'image/png': 'AAAA' } });
  });
});
