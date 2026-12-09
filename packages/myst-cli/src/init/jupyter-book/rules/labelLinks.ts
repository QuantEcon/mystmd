import { posix } from 'node:path';
import { findLinks, lineOfOffset, proseSegments } from '../blocks.js';
import type { UpgradeContext, UpgradeRule } from '../rule.js';

const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const LINK_PROTOCOLS = /^(mailto|tel|doi|wiki|xref|rrid|ror|github|data):/i;

/** Link text that is not plain text: markup, or a line break */
const MARKUP = /[`*_$\\[\]<>{}&~\n]/;

/**
 * Whether a label must be referenced with `{ref}`, not with a link to `#label`
 *
 * mystmd matches a link's URL to a label as markdown-it leaves it, and
 * markdown-it percent-encodes what a URL cannot carry (`#café-eq` is
 * `#caf%C3%A9-eq`, `<#My Figure>` is `#My%20Figure`); a parenthesis can end
 * the URL. `{ref}` takes the label as written.
 */
export function needsRef(label: string): boolean {
  return /[()]/.test(label) || encodeURI(label) !== label;
}

/**
 * The project file a bare link URL names, relative to the page or the project root
 */
function resolveFile(url: string, context: UpgradeContext): string | undefined {
  const files = new Set(context.files ?? []);
  const candidates = [posix.join(posix.dirname(context.path ?? ''), url), posix.normalize(url)];
  return candidates
    .flatMap((base) => [base, `${base}.md`, `${base}.ipynb`])
    .find((candidate) => files.has(candidate));
}

/**
 * `[text](label)`, a bare label as the URL, becomes `[text](#label)`, or
 * `{ref}`text <label>`` for a label that a URL cannot carry as written
 *
 * A URL that is neither a target in the project nor a file fails, and so does
 * a link to be rewritten as `{ref}` whose text is not plain. URLs with a
 * scheme, a path, an anchor or a file extension are not bare labels.
 */
export const labelLinks: UpgradeRule = {
  name: 'label-links',
  run(lines, api) {
    const { labels } = api.context;
    if (!labels) return;
    const known = new Map(labels.map((label) => [label.toLowerCase(), label]));
    // The URL is rewritten, or the whole link when it becomes `{ref}`
    for (const segment of proseSegments(lines, api.doc)) {
      const rewrites: { start: number; end: number; replacement: string }[] = [];
      for (const link of findLinks(segment.text)) {
        const { url } = link;
        const line = segment.start + lineOfOffset(segment.text, link.start);
        if (link.image) continue;
        if (/^[#/.]/.test(url) || /[#/?]/.test(url)) continue;
        if (URL_SCHEME.test(url) || LINK_PROTOCOLS.test(url)) continue;
        if (known.has(url.toLowerCase())) {
          if (!needsRef(url)) {
            const start = link.urlStart;
            rewrites.push({ start, end: start + url.length, replacement: `#${url}` });
          } else if (MARKUP.test(link.text) || url.includes('`')) {
            api.fail(
              line,
              `link to "${url}" needs {ref}, which takes plain text only: rewrite it by hand`,
            );
          } else {
            const content = link.text ? `${link.text} <${url}>` : url;
            rewrites.push({ start: link.start, end: link.end, replacement: `{ref}\`${content}\`` });
          }
          continue;
        }
        const file = resolveFile(url, api.context);
        if (file) {
          api.skip(line, `link to "${url}" names the file ${file}, not a label, left untouched`);
          continue;
        }
        // A file name with an extension, even a missing one, is not a label
        if (/\.[A-Za-z0-9]+$/.test(url)) continue;
        api.fail(line, `link to "${url}" is neither a target in the project nor a file`);
      }
      if (!rewrites.length) continue;
      let text = segment.text;
      for (const { start, end, replacement } of [...rewrites].sort((a, b) => b.start - a.start)) {
        text = `${text.slice(0, start)}${replacement}${text.slice(end)}`;
      }
      rewrites.forEach(({ start, end, replacement }) => {
        api.change(
          segment.start + lineOfOffset(segment.text, start),
          segment.text.slice(start, end),
          replacement,
        );
      });
      api.replace(segment.start, segment.end, text.split('\n'));
    }
  },
};
