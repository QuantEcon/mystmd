import { describe, expect, it } from 'vitest';
import { pointPageLinksAtWebsite } from './index';

const text = (value: string) => ({ type: 'text', value });
const tree = () => ({
  type: 'root',
  children: [
    { type: 'link', url: '/other', internal: true, children: [text('page')] },
    { type: 'link', url: '/', internal: true, children: [text('home')] },
    { type: 'link', url: 'https://example.com', children: [text('external')] },
    { type: 'card', url: '/other', internal: true, children: [] },
    {
      type: 'crossReference',
      urlSource: './other.md#sec',
      url: '/other',
      remote: true,
      html_id: 'sec',
      children: [text('section')],
    },
    // Into another MyST project
    {
      type: 'crossReference',
      url: '/page',
      remote: true,
      remoteBaseUrl: 'https://mystmd.org',
      children: [text('remote')],
    },
    // On this page
    { type: 'crossReference', identifier: 'here', children: [text('here')] },
  ],
});

describe('links to other pages in an ipynb export', () => {
  it('points them at the website', () => {
    const mdast = tree();
    pointPageLinksAtWebsite(mdast, 'https://example.org/book/');
    expect(mdast.children.map((node: any) => node.urlSource ?? node.url)).toEqual([
      'https://example.org/book/other',
      'https://example.org/book/',
      'https://example.com',
      'https://example.org/book/other',
      'https://example.org/book/other#sec',
      '/page',
      undefined,
    ]);
  });
  it('writes links as text without a website, and leaves references', () => {
    const mdast = tree();
    pointPageLinksAtWebsite(mdast);
    const [page, home, external, card, ...references] = mdast.children as any[];
    expect([page, home]).toEqual([text('page'), text('home')]);
    expect(external).toEqual(tree().children[2]);
    expect(card.url).toBeUndefined();
    expect(references).toEqual(tree().children.slice(4));
  });
});
