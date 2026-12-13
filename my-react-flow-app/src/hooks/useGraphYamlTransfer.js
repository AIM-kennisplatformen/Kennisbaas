import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { preparePaste } from '../clipboard/graphClipboardOperations';
import { payloadFromPortableGraph } from '../clipboard/graphFragmentYaml';
import { fragmentTopLeftForAnchor } from '../clipboard/graphPastePlan';
import { downloadKnowledgebase, exportWarningText, formatTransferIssues, previewCanvasImport, recheckCanvasImport } from '../utils/kbTransferApi';
import { canAddGraphRecords, GRAPH_CAPACITY_MESSAGE } from '../yjs/graphCapacity';

const PAUSED = 'Editing is paused. Nothing was imported.';
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const NOT_SAVED = 'Your latest edits are not saved yet. Try again in a moment.';
const REVISED = 'The graph changed. Review the new titles before importing.';
/** An authoritative answer that this preview can no longer be used. */
const STALE_STATUSES = new Set([403, 404, 409, 410]);

const contextOf = ({ ydoc, kbId, teamId, accountId, roomGeneration }) => ({ ydoc, kbId, teamId, accountId, roomGeneration });
const sameContext = (a, b) => a.ydoc === b.ydoc && a.kbId === b.kbId && a.teamId === b.teamId
  && a.accountId === b.accountId && a.roomGeneration === b.roomGeneration;

function countOf(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function summaryOf({ concepts, arrows }) {
  return `Added ${countOf(concepts, 'concept')}${arrows > 0 ? ` and ${countOf(arrows, 'arrow')}` : ''}`;
}

function issueLines(error) {
  const lines = formatTransferIssues(error);
  return Array.isArray(lines) && lines.length > 0 ? lines : ['The request failed. Try again.'];
}

/** The same plan, written the same way: titles and positions are what the preview showed. */
function planSignature(plan) {
  return JSON.stringify(plan.entities.map(({ label, position_x: x, position_y: y }) => [label, x, y]));
}

function previewImport(current, payload, anchor) {
  if (!current.canMutate || !current.schema) throw new Error(PAUSED);
  const prepared = preparePaste({
    ydoc: current.ydoc,
    payload,
    schema: current.schema,
    graphSubset: current.graphSubset,
    topLeft: fragmentTopLeftForAnchor({ size: payload.size, anchor }),
    forceMode: 'copy',
    fileImport: true,
  });
  if (!prepared.ok) throw new Error('The file contains wiki content that cannot be imported.');
  const { plan } = prepared;
  if (!canAddGraphRecords(current.ydoc, plan.conceptIds, plan.edgeIds)) throw new Error(GRAPH_CAPACITY_MESSAGE);
  const renames = payload.concepts.flatMap(({ id, label }, index) => (
    label === plan.entities[index].label ? [] : [{ id, from: label, to: plan.entities[index].label }]
  ));
  return { plan, renames, signature: planSignature(plan) };
}

/**
 * `.kb.yaml` transfer for the canvas. The server decodes, validates and
 * authorizes every file; this hook only previews copies against the live room,
 * replans on confirmation and writes through the guarded fragment insertion.
 *
 * Every operation owns an AbortController and the room context it started in
 * (document, knowledgebase, team, account, room generation). Leaving that
 * context aborts it, so a late response can neither start a download nor reopen
 * or confirm a preview.
 *
 * @param {object} options the canvas clipboard options
 * @param {import('yjs').Doc} options.ydoc
 * @param {string} options.kbId
 * @param {string|null} options.teamId
 * @param {string|null} options.accountId
 * @param {unknown} options.roomGeneration
 * @param {() => Promise<object|null>} [options.requestAcceptanceReceipt] resolves the
 *   journal acceptance receipt for everything written so far, or null when it cannot be confirmed
 */
export function useGraphYamlTransfer(options, { notify, commitPlan, getNodes }) {
  const latest = useRef(options);
  latest.current = options;
  const alive = useRef(true);
  const inputRef = useRef(null);
  const importRef = useRef(null);
  const exportRef = useRef(null);
  const schemaExportRef = useRef(null);
  const [review, setReview] = useState(null);
  const { ydoc, kbId, teamId, accountId, roomGeneration } = options;

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  // Same document, other room: a new team, account or generation is another context.
  useLayoutEffect(() => () => {
    importRef.current?.controller.abort();
    importRef.current = null;
    exportRef.current?.controller.abort();
    exportRef.current = null;
    schemaExportRef.current?.controller.abort();
    schemaExportRef.current = null;
    setReview(null);
  }, [ydoc, kbId, teamId, accountId, roomGeneration]);

  const begin = useCallback((slot, extra) => {
    slot.current?.controller.abort();
    const operation = { context: contextOf(latest.current), controller: new AbortController(), ...extra };
    slot.current = operation;
    return operation;
  }, []);
  const isLive = useCallback((operation) => {
    if (operation.controller.signal.aborted || !alive.current) return false;
    if (sameContext(operation.context, contextOf(latest.current))) return true;
    operation.controller.abort();
    return false;
  }, []);

  const exportKnowledgebase = useCallback(async (scope, targetIds = []) => {
    const current = latest.current;
    if (!current.kbId) return;
    const failed = scope === 'schema' ? 'Schema export failed.' : 'YAML export failed.';
    let conceptIds;
    if (scope === 'selection') {
      const visible = new Set(getNodes().map((node) => String(node.id)));
      conceptIds = [...new Set(targetIds.map(String))].filter((id) => visible.has(id));
      if (conceptIds.length === 0) {
        notify(`${failed} The selection changed. Select the concepts again to export.`);
        return;
      }
    }
    const slot = scope === 'schema' ? schemaExportRef : exportRef;
    const operation = begin(slot);
    try {
      let receipt;
      if (scope === 'selection') {
        // Data leaves only after everything the editor wrote is journal-accepted.
        try {
          receipt = await current.requestAcceptanceReceipt?.();
        } catch {
          receipt = null;
        }
        if (!isLive(operation)) return;
        const generation = receipt?.room_generation;
        if (!receipt || receipt.kb_id !== operation.context.kbId
          || (generation != null && operation.context.roomGeneration != null && String(generation) !== String(operation.context.roomGeneration))) {
          notify(`${failed} ${NOT_SAVED}`);
          return;
        }
      }
      const warnings = await downloadKnowledgebase(operation.context.kbId, {
        scope,
        teamId: operation.context.teamId,
        ...(scope === 'selection' ? { conceptIds, receipt } : {}),
        signal: operation.controller.signal,
      });
      if (!isLive(operation)) return;
      const texts = [...new Set(warnings.map(({ code }) => exportWarningText(code)))];
      notify(texts.length === 0 ? null : `Exported YAML. ${texts.join(' ')}`);
    } catch (error) {
      if (!isLive(operation)) return;
      const [first, ...rest] = issueLines(error);
      notify(`${failed} ${first}${rest.length > 0 ? ` (${rest.length} more)` : ''}`);
    } finally {
      if (slot.current === operation) slot.current = null;
    }
  }, [begin, getNodes, isLive, notify]);

  const exportYaml = useCallback((targetIds) => exportKnowledgebase('selection', targetIds), [exportKnowledgebase]);
  const exportSchemaYaml = useCallback(() => exportKnowledgebase('schema'), [exportKnowledgebase]);

  const chooseFile = useCallback((anchor) => {
    const { ydoc: document, kbId: knowledgebase, canMutate } = latest.current;
    if (!document || !knowledgebase || !canMutate || !inputRef.current) return;
    begin(importRef, { anchor, confirming: false });
    setReview(null);
    inputRef.current.value = '';
    inputRef.current.click();
  }, [begin]);

  const readFile = useCallback(async (event) => {
    const file = event.currentTarget.files?.[0];
    const request = importRef.current;
    if (!file || !request || !isLive(request)) return;
    const { name } = file;
    const refuse = (issues) => {
      notify(null);
      if (isLive(request)) setReview({ request, kind: 'error', name, issues });
    };
    if (file.size > MAX_FILE_BYTES) {
      refuse(['The YAML file is too large. The limit is 16 MiB.']);
      return;
    }
    notify(`Checking ${name}…`);
    let preview;
    try {
      preview = await previewCanvasImport(request.context.kbId, file, {
        teamId: request.context.teamId,
        signal: request.controller.signal,
      });
    } catch (error) {
      if (isLive(request)) refuse(issueLines(error));
      return;
    }
    if (!isLive(request)) return;
    try {
      const { graph } = preview;
      if (!Array.isArray(graph?.concepts) || !Array.isArray(graph?.arrows)) {
        refuse(['The server returned an unexpected response.']);
        return;
      }
      if (graph.concepts.length === 0 && graph.arrows.length === 0) {
        refuse(['This file has no concepts or arrows to add.']);
        return;
      }
      const payload = payloadFromPortableGraph(graph);
      const { renames, signature } = previewImport(latest.current, payload, request.anchor);
      notify(null);
      setReview({
        request,
        kind: 'ready',
        phase: 'ready',
        name,
        previewId: preview.preview_id,
        payload,
        counts: {
          concepts: graph.concepts.length,
          arrows: graph.arrows.length,
          wikis: graph.concepts.filter(({ wiki }) => typeof wiki === 'string' && wiki !== '').length,
        },
        warnings: Array.isArray(preview.warnings) ? preview.warnings : [],
        renames,
        signature,
        message: null,
      });
    } catch (error) {
      refuse([error.message]);
    }
  }, [isLive, notify]);

  const dismiss = useCallback(() => {
    importRef.current?.controller.abort();
    importRef.current = null;
    setReview(null);
  }, []);

  const confirm = useCallback(async () => {
    const request = review?.request;
    if (!request || review.kind !== 'ready' || review.phase !== 'ready' || importRef.current !== request) return;
    if (!isLive(request) || request.confirming) return;
    // Taken before any await: a second press can never start a second attempt.
    request.confirming = true;
    setReview({ ...review, phase: 'checking', message: null });
    const reopen = (patch) => {
      request.confirming = false;
      if (isLive(request)) setReview((previous) => (previous?.request === request ? { ...previous, ...patch } : previous));
    };

    try {
      await recheckCanvasImport(request.context.kbId, review.previewId, { signal: request.controller.signal });
    } catch (error) {
      if (!isLive(request)) return;
      reopen({ phase: STALE_STATUSES.has(error?.status) ? 'stale' : 'ready', message: issueLines(error)[0] });
      return;
    }
    if (!isLive(request)) return;

    // From here to the write there is no asynchronous gap: the plan is the live room's.
    let replanned;
    try {
      replanned = previewImport(latest.current, review.payload, request.anchor);
    } catch (error) {
      reopen({ phase: 'ready', message: error.message });
      return;
    }
    if (replanned.signature !== review.signature) {
      reopen({ phase: 'ready', renames: replanned.renames, signature: replanned.signature, message: REVISED });
      return;
    }
    if (!commitPlan(replanned.plan, GRAPH_CAPACITY_MESSAGE)) {
      reopen({ phase: 'ready', message: 'The graph could not accept this fragment. Nothing was imported.' });
      return;
    }

    // Inserted locally. The barrier is requested in the same turn as the write so it covers it.
    const { context } = request;
    const summary = summaryOf(review.counts);
    importRef.current = null;
    setReview(null);
    notify(`${summary}. Saving…`);
    let receipt = null;
    try {
      receipt = await latest.current.requestAcceptanceReceipt?.();
    } catch {
      receipt = null;
    }
    if (!alive.current || !sameContext(context, contextOf(latest.current))) return;
    notify(receipt != null && receipt.kb_id === context.kbId
      ? `${summary}. Saved.`
      : `${summary} here, but saving is not confirmed. Check the save status and do not import again unless you want another copy.`);
  }, [commitPlan, isLive, notify, review]);

  const activeReview = review !== null && !review.request.controller.signal.aborted
    && sameContext(review.request.context, { ydoc, kbId, teamId, accountId, roomGeneration })
    ? review : null;
  const dialog = useMemo(() => ({ inputRef, readFile, review: activeReview, dismiss, confirm, canMutate: options.canMutate }),
    [activeReview, confirm, dismiss, options.canMutate, readFile]);
  return { exportYaml, exportSchemaYaml, chooseFile, dialog };
}
