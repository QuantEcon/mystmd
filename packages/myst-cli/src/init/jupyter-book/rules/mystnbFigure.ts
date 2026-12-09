import yaml from 'js-yaml';
import type { UpgradeIssue, UpgradeRule } from '../rule.js';
import { excerpt } from '../rule.js';
import { codeCells, optionEntries } from './options.js';

/** A MyST-NB width as a code-cell `width`: a bare number is in pixels, as in Sphinx */
function widthValue(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return `${value}px`;
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const width = value.trim();
  return /^\d+(\.\d+)?$/.test(width) ? `${width}px` : width;
}

function yamlLine(key: string, value: string, indent: string): string[] {
  return yaml
    .dump({ [key]: value }, { lineWidth: -1 })
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => `${indent}${line}`);
}

/**
 * The `mystnb` figure metadata of a code cell becomes its own options:
 * `figure.name` becomes `label`, `figure.caption` becomes `caption`,
 * `figure.width` and `image.width` become `width`, and `image.alt` becomes
 * `alt` (the code-cell options of QuantEcon/mystmd#114)
 *
 * Any other key is unknown and fails, as do two different widths and an
 * option the cell already has; the cell is then left as it was. In a
 * notebook, the metadata of a code cell fails (see `mystnbCodeCellFailure`).
 */
export const mystnbFigure: UpgradeRule = {
  name: 'mystnb-figure',
  directives: ['code-cell'],
  run(lines, api) {
    codeCells(api.doc.blocks)
      .filter((block) => block.options.yaml)
      .forEach((block) => {
        const entries = optionEntries(lines, block);
        const index = entries.findIndex((entry) => !entry.nested && entry.key === 'mystnb');
        if (index < 0) return;
        const entry = entries[index];
        let end = index + 1;
        while (end < entries.length && entries[end].nested) end++;
        const subtree = entries.slice(index, end).map(({ line }) => lines[line]);
        let loaded: Record<string, unknown> | undefined;
        try {
          loaded = yaml.load(subtree.join('\n')) as Record<string, unknown>;
        } catch (error) {
          api.fail(entry.line, `mystnb metadata is not valid YAML: ${(error as Error).message}`);
          return;
        }
        // A key the option scan did not see as its own, such as a quoted one,
        // would be deleted with the mystnb lines
        const others = Object.keys(loaded ?? {}).filter((key) => key !== 'mystnb');
        if (others.length) {
          api.fail(
            entry.line,
            `the option ${others.join(', ')} follows mystnb: rewrite it by hand`,
          );
          return;
        }
        const mystnb = loaded?.mystnb;
        if (!mystnb || typeof mystnb !== 'object' || Array.isArray(mystnb)) {
          api.fail(entry.line, `mystnb metadata is not a mapping: rewrite it by hand`);
          return;
        }
        const unknown: string[] = [];
        const values: { label?: string; caption?: string; width?: string; alt?: string } = {};
        const widths: { path: string; value: string }[] = [];
        Object.entries(mystnb as Record<string, unknown>).forEach(([group, value]) => {
          if ((group !== 'figure' && group !== 'image') || !value || typeof value !== 'object') {
            unknown.push(group);
            return;
          }
          Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
            const path = `${group}.${key}`;
            const width = key === 'width' ? widthValue(item) : undefined;
            if (path === 'figure.name' && typeof item === 'string') {
              values.label = item;
            } else if (path === 'figure.caption' && typeof item === 'string') {
              values.caption = item;
            } else if (width !== undefined) {
              widths.push({ path, value: width });
            } else if (path === 'image.alt' && typeof item === 'string' && item.trim()) {
              values.alt = item;
            } else {
              unknown.push(path);
            }
          });
        });
        if (unknown.length) {
          api.fail(entry.line, `mystnb ${unknown.join(', ')} cannot be converted`);
          return;
        }
        // `figure.width` and `image.width` both size the output image
        if (new Set(widths.map(({ value }) => value)).size > 1) {
          api.fail(
            entry.line,
            `mystnb ${widths.map(({ path, value }) => `${path} (${value})`).join(' and ')} differ: the cell has one width`,
          );
          return;
        }
        if (widths.length) values.width = widths[0].value;
        const existing = entries.filter((item) => !item.nested).map((item) => item.key);
        // `name` is an alias of `label`
        const clash = [
          ...(values.label !== undefined
            ? existing.filter((key) => key === 'label' || key === 'name')
            : []),
          ...(values.caption !== undefined && existing.includes('caption') ? ['caption'] : []),
          ...(values.width !== undefined && existing.includes('width') ? ['width'] : []),
          ...(values.alt !== undefined && existing.includes('alt') ? ['alt'] : []),
        ];
        if (clash.length) {
          api.fail(entry.line, `the cell already has ${clash.join(' and ')}: rewrite it by hand`);
          return;
        }
        const indent = /^\s*/.exec(lines[entry.line])![0];
        const replacement = [
          ...(values.label !== undefined ? yamlLine('label', values.label, indent) : []),
          ...(values.caption !== undefined ? yamlLine('caption', values.caption, indent) : []),
          ...(values.width !== undefined ? yamlLine('width', values.width, indent) : []),
          ...(values.alt !== undefined ? yamlLine('alt', values.alt, indent) : []),
        ];
        const last = entries[end - 1].line;
        api.change(entry.line, excerpt(subtree), excerpt(replacement));
        api.replace(entry.line, last + 1, replacement);
      });
  },
};

/**
 * The failure for the `mystnb` metadata of a notebook's code cell, if it has any
 *
 * The upgrade rewrites only a notebook's markdown cells, and mystmd does not
 * read `mystnb` metadata, so the cell would lose its caption and figure
 * number: the metadata fails, at the cell's first line, naming the metadata
 * keys mystmd reads instead.
 */
export function mystnbCodeCellFailure(
  metadata: Record<string, unknown> | undefined,
): Omit<UpgradeIssue, 'file' | 'cell'> | undefined {
  const mystnb = metadata?.mystnb;
  if (mystnb === undefined) return undefined;
  const isMapping = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
  const keys = isMapping(mystnb)
    ? Object.entries(mystnb).flatMap(([group, value]) =>
        isMapping(value) ? Object.keys(value).map((key) => `${group}.${key}`) : [group],
      )
    : [];
  return {
    line: 1,
    rule: mystnbFigure.name,
    message: `mystnb ${keys.join(', ') || 'metadata'} on a notebook's code cell cannot be converted: the upgrade rewrites only a notebook's markdown cells, and mystmd does not read mystnb metadata; give the cell label, caption, width and alt metadata instead`,
  };
}
