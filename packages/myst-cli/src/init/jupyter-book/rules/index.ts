import type { UpgradeRule } from '../rule.js';
import { anyRole } from './anyRole.js';
import { bibliographyArgument } from './bibliography.js';
import { citeParenthetical } from './cite.js';
import { contentsDepth } from './contentsDepth.js';
import { docLinks } from './docLinks.js';
import { glueFigure } from './glueFigure.js';
import { hideOutputFalse } from './hideOutput.js';
import { imageScale } from './imageScale.js';
import { labelLinks } from './labelLinks.js';
import { mystnbFigure } from './mystnbFigure.js';
import { noExecuteTag } from './noExecute.js';
import { notebookHeader } from './notebookHeader.js';
import { collectLabels as collectDocumentLabels } from './labels.js';
import { onlyDirective, withoutLatexOnly } from './only.js';
import { proofKind } from './proofKind.js';
import { rawHtml } from './rawHtml.js';
import { youtube } from './youtube.js';

export { unreadDirective } from './unreadDirective.js';
export { planGlueLabels } from './glueFigure.js';
export { mystnbCodeCellFailure } from './mystnbFigure.js';

/**
 * Every target label a document defines, but for those in an `{only} latex`
 * block: the `only` rule deletes it, so they are not targets after the upgrade
 */
export function collectLabels(lines: string[]): string[] {
  return collectDocumentLabels(withoutLatexOnly(lines));
}

/**
 * The rewrite rules, in the order they run
 *
 * Each rule sees the document as the rules before it left it. Block rules run
 * before inline rules, so that an inline rule also reaches the content a block
 * rule moved.
 */
export const UPGRADE_RULES: UpgradeRule[] = [
  notebookHeader,
  // Before rawHtml, so that a {raw} latex block inside {only} latex goes with it
  onlyDirective,
  rawHtml,
  youtube,
  // Before imageScale, so that the scale of the figure it makes is converted too
  glueFigure,
  imageScale,
  contentsDepth,
  proofKind,
  bibliographyArgument,
  mystnbFigure,
  hideOutputFalse,
  noExecuteTag,
  docLinks,
  anyRole,
  labelLinks,
  citeParenthetical,
];
