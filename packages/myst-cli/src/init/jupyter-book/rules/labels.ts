import { scanDocument } from '../blocks.js';

// mystmd's own pattern for a target (`TARGET_PATTERN` in markdown-it-myst's
// `block.ts`): a label of other characters is not a target, so not counted
const TARGET = /^\s*\(([a-zA-Z0-9|@<>*./_\-+:]{1,100})\)=\s*$/;
const LABEL_OPTION = /^\s*:(?:label|name):\s*(.+?)\s*$/;
const LABEL_KEY = /^\s*(?:label|name):\s*(.+?)\s*$/;
const MATH_LABEL = /\$\$\s*\(([^()\s]+)\)\s*$/;

function unquote(value: string) {
  return value.replace(/^(['"])(.*)\1$/, '$2');
}

/**
 * Every target label a document defines
 *
 * Targets (`(label)=`), the `label` and `name` options of directives (as
 * option lines or in a `---` YAML block, where a `mystnb` figure keeps its
 * name) and the label after display maths (`$$ (label)`). The options of a
 * directive the scanner does not open (in a blockquote, say) are read by the
 * parser.
 */
export function collectLabels(lines: string[]): string[] {
  const doc = scanDocument(lines);
  const labels = new Set<string>();
  lines.forEach((line, index) => {
    if (doc.code[index] || doc.fence[index]) return;
    const target = TARGET.exec(line) ?? MATH_LABEL.exec(line);
    if (target) labels.add(target[1]);
  });
  doc.blocks.forEach((block) => {
    for (let k = block.options.start; k < block.options.end; k++) {
      const match = (block.options.yaml ? LABEL_KEY : LABEL_OPTION).exec(lines[k]);
      if (match) labels.add(unquote(match[1]));
    }
  });
  doc.unread.forEach(({ options }) => {
    [options.label, options.name].forEach((label) => {
      if (typeof label === 'string' && label) labels.add(label);
    });
  });
  return [...labels];
}
