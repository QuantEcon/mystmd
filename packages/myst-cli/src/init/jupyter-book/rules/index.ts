import type { UpgradeRule } from '../rule.js';
import { citeParenthetical } from './cite.js';
import { docLinks } from './docLinks.js';
import { hideOutputFalse } from './hideOutput.js';
import { noExecuteTag } from './noExecute.js';
import { notebookHeader } from './notebookHeader.js';
import { unreadDirective } from './unreadDirective.js';

export { collectLabels } from './labels.js';

/**
 * The rewrite rules, in the order they run
 *
 * Each rule sees the document as the rules before it left it. Block rules run
 * before inline rules, so that an inline rule also reaches the content a block
 * rule moved.
 */
const REWRITE_RULES: UpgradeRule[] = [
  notebookHeader,
  hideOutputFalse,
  noExecuteTag,
  docLinks,
  citeParenthetical,
];

/**
 * Every rule, in the order it runs: a directive that a rewrite rule acts on
 * but the upgrade cannot read fails first
 */
export const UPGRADE_RULES: UpgradeRule[] = [unreadDirective(REWRITE_RULES), ...REWRITE_RULES];
