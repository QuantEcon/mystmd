import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { unified } from 'unified';
import mystToMd, { writeMd } from '../src';
import { VFile } from 'vfile';

type TestCase = {
  title: string;
  markdown: string;
  mdast: Record<string, any>;
};

type TestCases = {
  title: string;
  cases: TestCase[];
};

const casesList: TestCases[] = fs
  .readdirSync(__dirname)
  .filter((file) => file.endsWith('.yml'))
  .map((file) => {
    const content = fs.readFileSync(path.join(__dirname, file), { encoding: 'utf-8' });
    return yaml.load(content) as TestCases;
  });

casesList.forEach(({ title, cases }) => {
  describe(title, () => {
    test.each(cases.map((c): [string, TestCase] => [c.title, c]))(
      '%s',
      (_, { markdown, mdast }) => {
        const pipe = unified().use(mystToMd);
        pipe.runSync(mdast as any);
        const file = pipe.stringify(mdast as any);
        expect(file.result).toEqual(markdown);
      },
    );
  });
});

describe('myst-to-md frontmatter', () => {
  test('empty frontmatter passes', () => {
    const pipe = unified().use(mystToMd, {});
    const mdast = {
      type: 'root',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hello world!' }] }],
    };
    pipe.runSync(mdast as any);
    const file = pipe.stringify(mdast as any);
    expect(file.result).toEqual('Hello world!');
  });
  test('simple frontmatter passes', () => {
    const pipe = unified().use(mystToMd, { title: 'My Title' });
    const mdast = {
      type: 'root',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hello world!' }] }],
    };
    pipe.runSync(mdast as any);
    const file = pipe.stringify(mdast as any);
    expect(file.result).toEqual('---\ntitle: My Title\n---\nHello world!');
  });
  test('frontmatter with licenses passes', () => {
    const pipe = unified().use(mystToMd, {
      title: 'My Title',
      license: {
        content: {
          id: 'Apache-2.0',
          name: 'Apache License 2.0',
          url: 'https://opensource.org/licenses/Apache-2.0',
          free: true,
          osi: true,
        },
        code: {
          name: 'Creative Commons Attribution 3.0 Unported',
          id: 'CC-BY-3.0',
          CC: true,
          url: 'https://creativecommons.org/licenses/by/3.0/',
        },
      },
    });
    const mdast = {
      type: 'root',
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Hello world!' }] }],
    };
    pipe.runSync(mdast as any);
    const file = pipe.stringify(mdast as any);
    expect(file.result).toEqual(
      '---\ntitle: My Title\nlicense:\n  content: Apache-2.0\n  code: CC-BY-3.0\n---\nHello world!',
    );
  });
});

describe('myst-to-md tables', () => {
  const cell = (value: string) => ({ type: 'tableCell', children: [{ type: 'text', value }] });
  const table = () => ({
    type: 'root',
    children: [
      {
        type: 'table',
        children: [
          { type: 'tableRow', children: [cell('a'), cell('b')] },
          { type: 'tableRow', children: [cell('a long cell'), cell('c')] },
        ],
      },
    ],
  });
  test('pads cells so that the pipes line up, by default', () => {
    expect(writeMd(new VFile(), table() as any).result).toEqual(
      '| a           | b |\n| ----------- | - |\n| a long cell | c |',
    );
  });
  test('writes cells unpadded with tablePipeAlign: false', () => {
    const file = writeMd(new VFile(), table() as any, undefined, { tablePipeAlign: false });
    expect(file.result).toEqual('| a | b |\n| - | - |\n| a long cell | c |');
  });
});
