import fs from 'node:fs';
import path from 'node:path';
import { filter } from 'unist-util-filter';
import { remove } from 'unist-util-remove';
import { selectAll } from 'unist-util-select';
import {
  MultiPageReferenceResolver,
  MystTransformer,
  SphinxTransformer,
  type IReferenceStateResolver,
} from 'myst-transforms';
import type { GenericNode, GenericParent } from 'myst-common';
import {
  copyNode,
  liftChildren,
  normalizeLabel,
  fileError,
  isTargetIdentifierNode,
  selectMdastNodes,
  NotebookCell,
} from 'myst-common';
import type { Dependency, Embed, Container, CrossReference, Link } from 'myst-spec-ext';
import { selectFile } from '../process/file.js';
import type { ISession } from '../session/types.js';
import { watch } from '../store/reducers.js';
import { castSession } from '../session/cache.js';
import type { MystData } from './crossReferences.js';
import { fetchMystLinkData, fetchMystXRefData, nodesFromMystXRefData } from './crossReferences.js';
import { fileFromSourceFolder, getSourceFolder } from './links.js';
import { minifyOutputsNodes } from './outputs.js';

function mutateEmbedNode(
  node: Embed,
  targetNode?: GenericNode | null,
  opts?: { url?: string; dataUrl?: string; targetFile?: string; sourceFile?: string },
) {
  const { url, dataUrl, targetFile, sourceFile } = opts ?? {};
  if (targetNode && node['remove-output']) {
    targetNode = filter(targetNode, (n: GenericNode) => {
      // This supports nodes of type 'output' or any other node with metadata suggesting it is type output
      return n.type !== 'output' && n.data?.type !== 'output';
    });
  }
  if (targetNode && node['remove-input']) {
    targetNode = filter(
      targetNode,
      (
        n: GenericNode,
        index: number | null | undefined,
        parent: GenericNode | undefined | null,
      ) => {
        // Remove code nodes that are children of notebook cells and not tagged as outputs
        return !(
          n.type === 'code' &&
          n.data?.type !== 'output' &&
          parent?.type === 'block' &&
          parent?.kind === NotebookCell.code
        );
      },
    );
  }
  selectAll('[identifier],[label],[html_id]', targetNode).forEach((idNode: GenericNode) => {
    // Non-target nodes may keep these properties
    if (!isTargetIdentifierNode(idNode)) return;
    delete idNode.identifier;
    delete idNode.label;
    delete idNode.html_id;
  });
  (selectAll('crossReference', targetNode) as CrossReference[]).forEach((targetXRef) => {
    if (!targetXRef.remote) {
      targetXRef.url = url;
      targetXRef.dataUrl = dataUrl;
      targetXRef.remote = true;
    }
  });
  if (targetFile && sourceFile) {
    // TODO: Other node types that point to a file?
    selectAll('image', targetNode).forEach((imageNode: GenericNode) => {
      if (imageNode.url) {
        const absoluteUrl = path.resolve(path.dirname(sourceFile), imageNode.url);
        if (fs.existsSync(absoluteUrl)) {
          imageNode.url = path.relative(path.dirname(targetFile), absoluteUrl);
        }
      }
      if (imageNode.urlSource) {
        const absoluteUrlSource = path.resolve(path.dirname(sourceFile), imageNode.urlSource);
        if (fs.existsSync(absoluteUrlSource)) {
          imageNode.urlSource = path.relative(path.dirname(targetFile), absoluteUrlSource);
        }
      }
    });
  }
  if (!targetNode) {
    node.children = [];
  } else if (targetNode.type === 'block') {
    // Do not nest a single block inside an embed
    node.children = targetNode.children as any[];
  } else {
    node.children = [targetNode as any];
  }
}

/**
 * Whether the data of an output is still as the notebook holds it, not minified
 *
 * A text output that is minified again is left as it was, but a minified
 * mime bundle holds objects in place of its strings, so it must not be.
 */
function isRawOutput(output: GenericNode): boolean {
  const data = output.jupyter_data;
  if (!data) return false;
  if (data.output_type === 'stream' || data.output_type === 'error') return !data.hash;
  return Object.values(data.data ?? {}).some(
    (value: any) => typeof value !== 'object' || Array.isArray(value) || !value?.content_type,
  );
}

/**
 * Show the outputs an embed copies, even when their own page removes or folds them
 *
 * An embed shows what it embeds: a cell whose output is removed (the
 * `remove-output` tag) or folded (`hide-output`) on its own page is shown,
 * open, where it is embedded. Only `outputs` nodes are changed; removed code
 * (`remove-input`) and removed cells (`remove-cell`) keep their visibility. A
 * removed output was never minified on its own page, so it is minified here,
 * to be written to the build with the other outputs of the embedding page; a
 * folded one already was.
 *
 * This runs on the embed once it is filled in, so it changes what the embed
 * shows, after `remove-input` has been applied. What is minified is decided by
 * the data, not by visibility: an output embedded by its own identifier comes
 * without its `outputs` node, and an embed copied from another page, while
 * that page shows it, may already say `show` while its data is still raw.
 */
async function showEmbeddedOutputs(
  session: ISession,
  embed: GenericNode,
  opts?: { minifyMaxCharacters?: number },
) {
  (selectAll('outputs', embed) as GenericNode[]).forEach((outputs) => {
    if (outputs.visibility === 'remove' || outputs.visibility === 'hide') {
      outputs.visibility = 'show';
    }
  });
  const raw = (selectAll('output', embed) as GenericNode[]).filter(isRawOutput);
  if (raw.length) await minifyOutputsNodes(session, [{ type: 'outputs', children: raw }], opts);
}

function targetsToTarget(targets: GenericNode[]): GenericNode {
  if (targets.length === 1) return copyNode(targets[0]);
  return { type: 'block', children: copyNode(targets) };
}

function isExternalLabel(label: string): boolean {
  return label.startsWith('xref:') || label.startsWith('myst:');
}

/**
 * The identifier an `{embed}` of this project names, and its file, if the label gives one.
 * Returns undefined if that file is not found.
 */
function localEmbedTarget(session: ISession, label: string, file: string) {
  let hash = label;
  let linkFile: string | undefined;
  if (label.includes('#')) {
    const sourceFileFolder = getSourceFolder(label, file, session.sourcePath());
    const linkFileWithTarget = fileFromSourceFolder(label, sourceFileFolder);
    if (!linkFileWithTarget) return;
    linkFile = linkFileWithTarget.split('#')[0];
    hash = linkFileWithTarget.slice(linkFile.length + 1);
  }
  return { identifier: normalizeLabel(hash)?.identifier, linkFile };
}

/**
 * The other files that the embeds of `files` copy from, each listed after those its own
 * embeds copy from, so that they can be post-processed in that order
 */
export function embedSourceFiles(
  session: ISession,
  files: string[],
  states: MultiPageReferenceResolver['states'],
): string[] {
  const seen = new Set(files);
  const sources: string[] = [];
  const visit = (file: string) => {
    const mdast = castSession(session).$getMdast(file)?.post?.mdast;
    if (!mdast) return;
    const state = new MultiPageReferenceResolver(states, file);
    (selectAll('embed', mdast) as Embed[]).forEach((node) => {
      const label = node.source?.label;
      if (!label || isExternalLabel(label)) return;
      const { identifier, linkFile } = localEmbedTarget(session, label, file) ?? {};
      if (!identifier) return;
      const source = state.resolveStateProvider(identifier, linkFile)?.filePath;
      if (!source || seen.has(source)) return;
      seen.add(source);
      visit(source);
      sources.push(source);
    });
  };
  files.forEach(visit);
  return sources;
}

/**
 * This is the {embed} directive, that embeds nodes from elsewhere in a page.
 */
export async function embedTransform(
  session: ISession,
  mdast: GenericParent,
  file: string,
  dependencies: Dependency[],
  state: IReferenceStateResolver,
  opts?: { minifyMaxCharacters?: number },
) {
  const references = Object.values(castSession(session).$externalReferences);
  const mystTransformer = new MystTransformer(references);
  const embedNodes = selectAll('embed', mdast) as Embed[];
  const showOutputs: Embed[] = [];
  await Promise.all(
    embedNodes.map(async (node) => {
      const vfile = state.vfile;
      const label = node.source?.label;
      if (!label) {
        fileError(vfile, 'Embed node does not have a label', { node });
        return;
      }
      if (isExternalLabel(label)) {
        if (!mystTransformer.test(label)) {
          let note: string;
          const sphinxTransformer = new SphinxTransformer(references);
          if (sphinxTransformer.test(label)) {
            note = 'Embed target must be a MyST project, not intersphinx.';
          } else {
            note = 'Embed target must be a MyST project and included in your project references.';
          }
          fileError(vfile, `Cannot embed "${label}"`, { node, note });
          return;
        }
        const referenceLink: Link = {
          type: 'link',
          url: label,
          urlSource: label,
          children: [],
        };
        const transformed = mystTransformer.transform(referenceLink, vfile);
        const referenceXRef = referenceLink as any as CrossReference;
        if (transformed) {
          let data: MystData | undefined;
          let targetNodes: GenericNode[] | undefined;
          if (referenceXRef.identifier) {
            data = await fetchMystXRefData(session, referenceXRef, vfile);
            if (!data) return;
            targetNodes = nodesFromMystXRefData(data, referenceXRef.identifier, vfile, {
              urlSource: label,
              // TODO: maxNodes - settable via embed directive
            });
          } else {
            data = await fetchMystLinkData(session, referenceLink, vfile);
            if (!data?.mdast) return;
            targetNodes = data.mdast.children;
          }
          if (!targetNodes?.length) return;
          const targetNode = targetsToTarget(targetNodes);
          (selectAll('crossReference', targetNode) as CrossReference[]).forEach((targetXRef) => {
            // If target xref already has remoteBaseUrl, it can be unchanged in the embedded context
            if (targetXRef.remoteBaseUrl) return;
            // Otherwise, the remoteBaseUrl is added from the embed context
            targetXRef.remoteBaseUrl = referenceXRef.remoteBaseUrl;
          });
          (selectAll('link', targetNode) as Link[]).forEach((targetLink) => {
            if (!targetLink.internal) return;
            targetLink.internal = false;
            targetLink.url = `${referenceXRef.remoteBaseUrl}${targetLink.url}`;
            if (targetLink.dataUrl) {
              targetLink.dataUrl = `${referenceXRef.remoteBaseUrl}${targetLink.dataUrl}`;
            }
          });
          (selectAll('[source]', targetNode) as { source?: Dependency }[]).forEach((target) => {
            if (!target.source) return;
            target.source.remoteBaseUrl = referenceXRef.remoteBaseUrl;
          });
          mutateEmbedNode(node, targetNode, referenceXRef);
          // Remote dependency, not added as local dependency
          const source: Dependency = {
            url: referenceXRef.url,
            remoteBaseUrl: referenceXRef.remoteBaseUrl,
            label,
          };
          if (data.kind) source.kind = data.kind;
          if (data.slug) source.slug = data.slug;
          if (data.location) source.location = data.location;
          if (data.frontmatter?.title) source.title = data.frontmatter.title;
          if (data.frontmatter?.short_title) source.short_title = data.frontmatter.short_title;
          node.source = source;
        }
        return;
      }
      const localTarget = localEmbedTarget(session, label, file);
      if (!localTarget) return;
      const { identifier, linkFile } = localTarget;
      if (!identifier) {
        fileError(vfile, 'Embed node does not have label', { node });
        return;
      }
      const stateProvider = state.resolveStateProvider(identifier, linkFile);
      if (!stateProvider) return;
      const cache = castSession(session);
      const pageMdast = cache.$getMdast(stateProvider.filePath)?.post?.mdast;
      if (!pageMdast) return;
      let targetNodes: GenericNode[];
      const isFileTarget = !!stateProvider.getFileTarget(identifier);
      if (isFileTarget) {
        targetNodes = pageMdast.children;
      } else {
        targetNodes = selectMdastNodes(pageMdast, identifier).nodes;
      }
      if (!targetNodes?.length) {
        fileError(vfile, `Embed target for "${label}" not found`, { node });
        return;
      }
      const target = targetsToTarget(targetNodes);
      // The embed of a single node, such as a cell, shows its outputs; a page or
      // a section, which may hold many cells, is embedded as it is
      if (!isFileTarget && targetNodes.length === 1 && !node['remove-output']) {
        showOutputs.push(node);
      }
      if (!(state as MultiPageReferenceResolver).states) {
        // Single page case - we do not need to update urls/dependencies
        mutateEmbedNode(node, target);
        return;
      }
      const { url, dataUrl, filePath } = stateProvider;
      mutateEmbedNode(node, target, { url, dataUrl, targetFile: file, sourceFile: filePath });
      if (!url) return;
      const source: Dependency = { url, label };
      if (filePath) {
        session.store.dispatch(
          watch.actions.addLocalDependency({
            path: file,
            dependency: filePath,
          }),
        );
        const { kind, slug, frontmatter, location } = selectFile(session, filePath) ?? {};
        if (kind) source.kind = kind;
        if (slug) source.slug = slug;
        if (location) source.location = location;
        if (frontmatter?.title) source.title = frontmatter.title;
        if (frontmatter?.short_title) source.short_title = frontmatter.short_title;
      }
      node.source = source;
      if (!dependencies.map((dep) => dep.url).includes(url)) dependencies.push(source);
    }),
  );
  // Outputs are shown once every local embed is filled in: minifying waits, and
  // an embed is filled in without waiting, so that a later embed that copies it
  // finds it filled
  await Promise.all(showOutputs.map((node) => showEmbeddedOutputs(session, node, opts)));
  // If a figure contains a single embed node, move the source info to the figure and lift
  // the embed children, eliminating the embed node.
  const containerNodes = selectAll('container', mdast) as Container[];
  containerNodes.forEach((node: GenericNode) => {
    const containerEmbeds = node.children?.filter((child: GenericNode) => child.type === 'embed');
    if (containerEmbeds?.length === 1) {
      node.source = { ...containerEmbeds[0].source };
      containerEmbeds[0].type = '_lift';
      // If the figure's embedded content is _another_ figure, just lift out the children except caption/legend
      if (
        containerEmbeds[0].children?.length === 1 &&
        containerEmbeds[0].children[0].type === 'container'
      ) {
        containerEmbeds[0].children[0].type = '_lift';
        // It would be nice to keep these if there is not another caption defined on 'node' but that leads to
        // issues with the current figure enumeration resolution, since embedding happens after referencing...
        remove(containerEmbeds[0].children[0], 'caption');
        remove(containerEmbeds[0].children[0], 'legend');
      }
    }
  });
  // If embed node contains a single figure, copy the source info to the figure
  const remainingEmbedNodes = selectAll('embed', mdast) as Embed[];
  remainingEmbedNodes.forEach((node: Embed) => {
    if (node.children?.length === 1 && node.children[0].type === 'container') {
      (node.children[0] as any).source = { ...node.source };
      (node as any).type = '_lift';
    }
  });
  liftChildren(mdast, '_lift');
}
