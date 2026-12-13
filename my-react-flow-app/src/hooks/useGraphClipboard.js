import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useStoreApi } from '@xyflow/react';

import { graphClipboardStore } from '../clipboard/graphClipboardStore';
import { clipboardShortcut } from '../clipboard/clipboardShortcuts';
import { clipboardMarkerValue, extractClipboardPayload } from '../clipboard/graphClipboardFormat';
import { buildCopyFragment, cutSourceSignature, preparePaste } from '../clipboard/graphClipboardOperations';
import { captureGraphPng } from '../clipboard/graphClipboardImage';
import {
  PASTE_CASCADE_PX,
  formatPasteCapacityMessage,
  formatPasteNotice,
  fragmentTopLeftForAnchor,
  getRevealViewport,
} from '../clipboard/graphPastePlan';
import { canAddGraphRecords } from '../yjs/graphCapacity';
import { isMod } from '../utils/platform';
import { CLIPBOARD_SINK_ATTRIBUTE, isDialogOpen, keyTargetKind } from '../utils/keyTarget';

export const UNREADABLE_CLIPBOARD_MESSAGE = 'The clipboard content could not be pasted.';
export const CUT_TOO_LARGE_MESSAGE = 'These concepts are too large to move through the clipboard, so nothing was cut.';
export const COPY_IN_TAB_MESSAGE = "Copied in this tab; the system clipboard wasn't available, so use Paste here.";
export const COPY_FAILED_MESSAGE = 'The concepts could not be copied.';
export const CUT_FAILED_MESSAGE = 'The concepts could not be cut.';
export const CUT_IN_TAB_MESSAGE = 'Cut. The system clipboard was not available, so use Paste here in this tab to put the concepts back.';
export const CUT_CHANGED_MESSAGE = 'These concepts changed while you were cutting them, so nothing was cut. Try again.';
export const COPY_IMAGE_FAILED_MESSAGE = 'Copied concepts, but their image could not be copied.';
export const CUT_IMAGE_FAILED_MESSAGE = 'Cut concepts, but their image could not be copied.';

const FLOW_SELECTOR = '.react-flow';

function countLabel(count) {
  return `${count} ${count === 1 ? 'concept' : 'concepts'}`;
}

function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  if (target.hasAttribute(CLIPBOARD_SINK_ATTRIBUTE)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** @returns {Promise<boolean>} whether the system clipboard now holds the entry */
async function writeSystemClipboard({ html, text }, image) {
  try {
    if (typeof ClipboardItem !== 'function' || !navigator.clipboard?.write) return false;
    // Start the write in the user gesture. The image may finish later without
    // losing Safari's transient activation. PNG first also advertises it as the
    // preferred external representation; Kennisbaas explicitly reads the HTML.
    await navigator.clipboard.write([new ClipboardItem({
      'image/png': image,
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' }),
    })]);
    return true;
  } catch {
    // The in-memory clipboard still serves pastes in this browser.
    return false;
  }
}

function entryOf(fragment) {
  return { payload: fragment.payload, html: fragment.html, text: fragment.text };
}

/** Put an entry on the system clipboard synchronously, inside a clipboard event. */
function writeClipboardEvent(clipboardData, entry) {
  clipboardData.setData('text/html', entry.html);
  clipboardData.setData('text/plain', entry.text);
}

/** True while the in-memory clipboard holds concepts ("Paste Here" is possible). */
export function useHasGraphClipboard() {
  return useSyncExternalStore(
    graphClipboardStore.subscribe,
    () => graphClipboardStore.getEntry() !== null,
    () => false,
  );
}

/**
 * Copy, cut, paste, duplicate and select-all for the canvas.
 *
 * Keyboard shortcuts route the browser's own copy/cut/paste command to a
 * hidden contenteditable "sink", because WebKit and Gecko only fire those
 * events with a selection or on editable content. The keydown handler never
 * restores focus itself: the edit command runs after it. Focus returns to the
 * previously focused element in the clipboard event handler, with a timer as
 * a fallback for a browser that sends no event.
 *
 * @param {object} options
 * @param {import('yjs').Doc} options.ydoc
 * @param {object} options.schema
 * @param {{fieldName: string|null, assignedValues: string[]}} options.graphSubset
 * @param {string} options.kbSlug
 * @param {boolean} options.canMutate editing allowed, no layout animation or drag
 * @param {() => object[]} options.getNodes React Flow nodes
 * @param {(id: string) => object | undefined} [options.getInternalNode] React Flow's internal node, for measured sizes
 * @param {() => string[]} options.getTargetIds selection, else the focused concept
 * @param {() => {x:number,y:number,zoom:number}} options.getViewport
 * @param {(viewport: object, options?: object) => void} options.setViewport
 * @param {(position: {x:number,y:number}) => {x:number,y:number}} options.screenToFlowPosition
 * @param {() => {left:number,top:number,right:number,bottom:number} | null} [options.getVisibleArea] client rect of the unobstructed graph area
 * @param {(plan: object, options: {capacityMessage: string}) => boolean} options.insertGraphFragment
 * @param {(ids: string[]) => boolean} options.deleteEntities
 * @param {(ids: string[]) => void} [options.onBeforeRemove] before a cut deletes concepts
 * @param {(ids: string[]) => void} options.onPasted pasted concepts become the selection
 * @param {() => void} options.onSelectAll
 * @param {(message: string|null) => void} options.notify failure and limit messages
 * @param {(text: string) => void} [options.announce] screen-reader announcement
 * @param {number} [options.minZoom] the canvas's zoom limits (React Flow defaults 0.5 and 2)
 * @param {number} [options.maxZoom]
 */
export function useGraphClipboard(options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const sinkRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const releaseTimerRef = useRef(null);
  const pointerRef = useRef(null);
  const cascadeRef = useRef({ payloadId: null, key: null, count: 0 });
  const hasClipboard = useHasGraphClipboard();
  const clipboardOperationRef = useRef(0);
  const flowStore = useStoreApi();

  const announce = useCallback((text) => optionsRef.current.announce?.(text), []);

  const hasTextSelection = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.toString().trim() === '') return false;
    return !sinkRef.current?.contains(selection.anchorNode);
  }, []);

  const releaseSink = useCallback(() => {
    clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = null;
    const sink = sinkRef.current;
    if (!sink) return;
    if (document.activeElement === sink) {
      const previous = restoreFocusRef.current;
      if (previous?.isConnected) {
        // Refocusing a node would make React Flow centre it when it is off
        // screen (and :focus-visible), moving the canvas away from a paste.
        const { autoPanOnNodeFocus } = flowStore.getState();
        flowStore.setState({ autoPanOnNodeFocus: false });
        try {
          previous.focus({ preventScroll: true });
        } finally {
          flowStore.setState({ autoPanOnNodeFocus });
        }
      } else {
        sink.blur();
      }
    }
    const selection = window.getSelection();
    if (selection && sink.contains(selection.anchorNode)) selection.removeAllRanges();
    sink.textContent = '';
    restoreFocusRef.current = null;
  }, [flowStore]);

  const routeToSink = useCallback((selectContent) => {
    const sink = sinkRef.current;
    if (!sink) return;
    const active = document.activeElement;
    restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
    sink.textContent = selectContent ? ' ' : '';
    sink.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(sink);
    if (!selectContent) range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = setTimeout(releaseSink, 0);
  }, [releaseSink]);

  const getFlowElement = useCallback(() => document.querySelector(FLOW_SELECTOR), []);

  const revealBounds = useCallback((bounds) => {
    const current = optionsRef.current;
    const flowElement = getFlowElement();
    if (!flowElement) return;
    const rect = flowElement.getBoundingClientRect();
    const visible = current.getVisibleArea?.() ?? rect;
    const next = getRevealViewport({
      bounds,
      viewport: current.getViewport(),
      area: {
        left: visible.left - rect.left,
        top: visible.top - rect.top,
        right: visible.right - rect.left,
        bottom: visible.bottom - rect.top,
      },
      minZoom: current.minZoom ?? 0.5,
      maxZoom: current.maxZoom ?? 2,
    });
    if (next) current.setViewport(next, { duration: 300 });
  }, [getFlowElement]);

  /** Where a paste without an explicit point lands: the pointer over the canvas, else the visible centre. */
  const defaultAnchor = useCallback(() => {
    const current = optionsRef.current;
    const pointer = pointerRef.current;
    if (pointer) {
      return {
        flow: current.screenToFlowPosition({ x: pointer.x, y: pointer.y }),
        key: `pointer:${Math.round(pointer.x)},${Math.round(pointer.y)}`,
      };
    }
    const area = current.getVisibleArea?.() ?? getFlowElement()?.getBoundingClientRect();
    const centre = area
      ? { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    return { flow: current.screenToFlowPosition(centre), key: 'centre' };
  }, [getFlowElement]);

  const commitPlan = useCallback((plan, capacityMessage = formatPasteCapacityMessage(plan.conceptIds.length, plan.edgeIds.length)) => {
    const current = optionsRef.current;
    const written = current.insertGraphFragment(plan, { capacityMessage });
    if (!written) return false;
    current.onPasted(plan.conceptIds);
    revealBounds(plan.bounds);
    return true;
  }, [revealBounds]);

  const fragmentFor = useCallback((ids) => {
    const current = optionsRef.current;
    if (!current.ydoc || ids.length === 0) return null;
    // Controlled nodes only carry `measured` when their owner applies React
    // Flow's dimension changes; the internal node always has it.
    const nodes = current.getNodes().map((node) => (
      node.measured?.width ? node : { ...node, measured: current.getInternalNode?.(node.id)?.measured }
    ));
    return buildCopyFragment({
      ydoc: current.ydoc,
      nodes,
      targetIds: ids,
      schema: current.schema,
      kbSlug: current.kbSlug,
    });
  }, []);

  const writeFragment = useCallback((fragment, clipboardData, isCurrent) => {
    const entry = entryOf(fragment);
    // Keep the synchronous graph/text copy as a fallback for a denied async
    // write, and for a Paste pressed before image encoding has finished.
    if (clipboardData) writeClipboardEvent(clipboardData, entry);
    if (typeof ClipboardItem !== 'function' || !navigator.clipboard?.write) {
      return Promise.resolve({ written: Boolean(clipboardData), imageWritten: false });
    }
    const image = captureGraphPng(getFlowElement(), {
      nodeIds: fragment.payload.concepts.map(({ id }) => id),
      edgeIds: fragment.payload.relations.map(({ id }) => id),
    }).then((blob) => {
      // A newer graph/text copy or logout must never be overwritten by a slow
      // image from the previous operation.
      if (!isCurrent()) throw new DOMException('Copy was superseded', 'AbortError');
      return blob;
    });
    // A denied write need not consume the image promise.
    void image.catch(() => {});
    return writeSystemClipboard(entry, image).then((written) => ({
      written: written || Boolean(clipboardData), imageWritten: written,
    }));
  }, [getFlowElement]);

  const copyIds = useCallback((ids, clipboardData = null) => {
    const fragment = fragmentFor(ids);
    if (!fragment) return false;
    optionsRef.current.notify(null);
    const entry = entryOf(fragment);
    const operation = ++clipboardOperationRef.current;
    graphClipboardStore.setCopy(entry);
    const isCurrent = () => clipboardOperationRef.current === operation
      && graphClipboardStore.getEntry()?.payload.id === entry.payload.id;
    void writeFragment(fragment, clipboardData, isCurrent).then(({ written, imageWritten }) => {
      if (!isCurrent()) return;
      if (!written) {
        graphClipboardStore.protect(entry.payload.id);
        optionsRef.current.notify(COPY_IN_TAB_MESSAGE);
      } else if (!imageWritten) {
        optionsRef.current.notify(COPY_IMAGE_FAILED_MESSAGE);
      }
      announce(`${countLabel(fragment.payload.concepts.length)} copied`);
    });
    return true;
  }, [announce, fragmentFor, writeFragment]);

  const cutIds = useCallback((ids, clipboardData = null) => {
    const current = optionsRef.current;
    if (!current.canMutate) return false;
    const fragment = fragmentFor(ids);
    if (!fragment) return false;
    // Never delete what could not be pasted back.
    if (!fragment.travels) {
      current.notify(CUT_TOO_LARGE_MESSAGE);
      return false;
    }
    current.notify(null);
    const entry = entryOf(fragment);
    const conceptIds = fragment.payload.concepts.map(({ id }) => id);
    const source = { ydoc: current.ydoc, signature: cutSourceSignature(current.ydoc, conceptIds) };
    const operation = ++clipboardOperationRef.current;
    graphClipboardStore.setCopy(entry);
    const isCurrent = () => clipboardOperationRef.current === operation
      && graphClipboardStore.getEntry()?.payload.id === entry.payload.id;
    const removeOriginals = (systemClipboardHolds) => {
      if (!isCurrent()) return false;
      const latest = optionsRef.current;
      if (!latest.canMutate) {
        if (!systemClipboardHolds) graphClipboardStore.protect(entry.payload.id);
        return false;
      }
      // The menu waits for the write. Reject edits or new relations that were
      // not in the snapshot, and reject a switched knowledgebase.
      if (latest.ydoc !== source.ydoc || cutSourceSignature(latest.ydoc, conceptIds) !== source.signature) {
        if (!systemClipboardHolds) graphClipboardStore.protect(entry.payload.id);
        latest.notify(CUT_CHANGED_MESSAGE);
        return false;
      }
      latest.onBeforeRemove?.(conceptIds);
      if (latest.deleteEntities(conceptIds) === false) {
        if (!systemClipboardHolds) graphClipboardStore.protect(entry.payload.id);
        return false;
      }
      graphClipboardStore.setCut(entry, {
        kbSlug: latest.kbSlug,
        boundaryRelations: fragment.boundaryRelations,
        createdAt: fragment.createdAt,
      });
      return true;
    };
    // Cloning starts synchronously, before Cut removes any source DOM.
    const writing = writeFragment(fragment, clipboardData, isCurrent);
    // Keyboard Cut already supplied a recoverable structured clipboard event.
    // Keep its immediate deletion/restore behavior while the frozen PNG encodes.
    const removed = clipboardData ? removeOriginals(true) : false;
    void writing.then(({ written, imageWritten }) => {
      if (!isCurrent()) return;
      if (!(clipboardData ? removed : removeOriginals(written))) return;
      optionsRef.current.notify(!written ? CUT_IN_TAB_MESSAGE : !imageWritten ? CUT_IMAGE_FAILED_MESSAGE : null);
      announce(`${countLabel(conceptIds.length)} cut`);
    });
    return true;
  }, [announce, fragmentFor, writeFragment]);

  const pastePayload = useCallback((payload, anchor) => {
    const current = optionsRef.current;
    if (!current.canMutate || !current.ydoc) return false;
    current.notify(null);
    const cascade = cascadeRef.current;
    const count = cascade.payloadId === payload.id && cascade.key === anchor.key ? cascade.count + 1 : 0;
    const prepared = preparePaste({
      ydoc: current.ydoc,
      payload,
      cutRecord: graphClipboardStore.getCutRecord(),
      kbSlug: current.kbSlug,
      schema: current.schema,
      graphSubset: current.graphSubset,
      topLeft: fragmentTopLeftForAnchor({
        size: payload.size,
        anchor: anchor.flow,
        cascadeIndex: count,
        zoom: current.getViewport().zoom,
      }),
    });
    if (!prepared.ok) {
      current.notify(UNREADABLE_CLIPBOARD_MESSAGE);
      return false;
    }
    const { plan } = prepared;
    if (plan.conceptIds.length === 0) return false;
    if (!commitPlan(plan)) {
      // Over the capacity the binding already says why; other refusals wrote nothing either.
      if (canAddGraphRecords(current.ydoc, plan.conceptIds, plan.edgeIds)) current.notify(UNREADABLE_CLIPBOARD_MESSAGE);
      return false;
    }
    cascadeRef.current = { payloadId: payload.id, key: anchor.key, count };
    if (plan.mode === 'restore') graphClipboardStore.consumeCut(payload.id);
    current.notify(formatPasteNotice(plan.notices, plan.conceptIds.length));
    announce(`${countLabel(plan.conceptIds.length)} pasted`);
    return true;
  }, [announce, commitPlan]);

  const duplicate = useCallback((ids) => {
    const current = optionsRef.current;
    if (!current.canMutate) return false;
    const fragment = fragmentFor(ids);
    if (!fragment) return false;
    current.notify(null);
    const offset = PASTE_CASCADE_PX / current.getViewport().zoom;
    const prepared = preparePaste({
      ydoc: current.ydoc,
      payload: fragment.payload,
      cutRecord: null,
      kbSlug: current.kbSlug,
      schema: current.schema,
      graphSubset: current.graphSubset,
      topLeft: { x: fragment.origin.x + offset, y: fragment.origin.y + offset },
      forceMode: 'copy',
    });
    if (!prepared.ok || !commitPlan(prepared.plan)) return false;
    announce(`${countLabel(prepared.plan.conceptIds.length)} duplicated`);
    return true;
  }, [announce, commitPlan, fragmentFor]);

  const pasteFromMemory = useCallback((flowPosition = null) => {
    const entry = graphClipboardStore.getEntry();
    if (!entry) return false;
    const anchor = flowPosition
      ? { flow: flowPosition, key: `point:${Math.round(flowPosition.x)},${Math.round(flowPosition.y)}` }
      : defaultAnchor();
    return pastePayload(entry.payload, anchor);
  }, [defaultAnchor, pastePayload]);

  const handlePaste = useCallback((event, fromSink) => {
    const current = optionsRef.current;
    if (!current.canMutate) {
      if (fromSink) event.preventDefault();
      return;
    }
    const html = event.clipboardData?.getData('text/html') ?? '';
    const result = extractClipboardPayload(html);
    if (result.status === 'none') {
      // The system clipboard moved on, so "Paste Here" must not offer old concepts.
      graphClipboardStore.clear();
      if (fromSink) event.preventDefault();
      return;
    }
    event.preventDefault();
    const memory = graphClipboardStore.getEntry();
    if (result.status === 'invalid') {
      // This tab's own copy that is too large to travel still pastes here. The
      // clipboard rewrites the HTML around the marker, so compare the marker.
      const marker = clipboardMarkerValue(html);
      if (memory && marker !== null && marker === clipboardMarkerValue(memory.html)) {
        pastePayload(memory.payload, defaultAnchor());
      } else {
        current.notify(UNREADABLE_CLIPBOARD_MESSAGE);
      }
      return;
    }
    // A payload this tab wrote is trusted (and may be a cut to restore).
    const payload = memory?.payload.id === result.payload.id ? memory.payload : result.payload;
    if (payload === result.payload) {
      // Mirrored for Paste Here, but never over a pending cut: whether or not
      // this paste fits, the cut stays restorable.
      graphClipboardStore.rememberPasted({ payload, html, text: event.clipboardData.getData('text/plain') });
    }
    pastePayload(payload, defaultAnchor());
  }, [defaultAnchor, pastePayload]);

  // The sink: focusable, editable, fixed so focusing it never scrolls.
  useEffect(() => {
    const sink = document.createElement('div');
    sink.setAttribute(CLIPBOARD_SINK_ATTRIBUTE, '');
    sink.setAttribute('contenteditable', 'true');
    sink.tabIndex = -1;
    Object.assign(sink.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '1px',
      height: '1px',
      overflow: 'hidden',
      opacity: '0',
      pointerEvents: 'none',
      whiteSpace: 'pre',
      zIndex: '-1',
    });
    document.body.append(sink);
    sinkRef.current = sink;
    return () => {
      clearTimeout(releaseTimerRef.current);
      sink.remove();
      sinkRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      const action = clipboardShortcut(event, isMod);
      if (!action || event.defaultPrevented) return;
      if (keyTargetKind(event) !== 'canvas' || isDialogOpen()) return;
      const current = optionsRef.current;
      if (action === 'suppress') {
        // A held-down paste, cut or duplicate would write at key-repeat speed.
        event.preventDefault();
        return;
      }
      if (action === 'select-all') {
        event.preventDefault();
        current.onSelectAll();
        return;
      }
      if (action === 'duplicate') {
        event.preventDefault(); // the browser's bookmark shortcut
        duplicate(current.getTargetIds());
        return;
      }
      if (action === 'paste') {
        if (current.canMutate) routeToSink(false);
        return;
      }
      if (hasTextSelection() || current.getTargetIds().length === 0) return;
      if (action === 'cut' && !current.canMutate) return;
      // Let the keydown run on: the browser's edit command fires on the sink.
      routeToSink(true);
    };

    const onClipboardEvent = (event) => {
      const sink = sinkRef.current;
      const fromSink = Boolean(sink) && (event.target === sink || sink.contains(event.target));
      try {
        if (!fromSink) {
          const kind = keyTargetKind(event);
          const copiesText = kind === 'wiki' || kind === 'input' || hasTextSelection();
          if (copiesText) {
            // Text copied elsewhere replaces what "Paste Here" may offer, also
            // when its editor already handled the event (Lexical always does).
            if (event.type !== 'paste') clipboardOperationRef.current += 1;
            if (event.type !== 'paste') graphClipboardStore.clear();
            return;
          }
          if (event.defaultPrevented || kind !== 'canvas' || isDialogOpen()) return;
        }
        if (event.type === 'paste') {
          handlePaste(event, fromSink);
          return;
        }
        const ids = optionsRef.current.getTargetIds();
        if (!fromSink && ids.length === 0) return;
        // Claim the event first: if building the copy fails, neither the sink's
        // placeholder nor half a payload may reach the user's clipboard.
        event.preventDefault();
        try {
          if (event.type === 'copy') copyIds(ids, event.clipboardData);
          else cutIds(ids, event.clipboardData);
        } catch (error) {
          console.error('[graph clipboard] copy failed', error);
          optionsRef.current.notify(event.type === 'copy' ? COPY_FAILED_MESSAGE : CUT_FAILED_MESSAGE);
        }
      } finally {
        if (fromSink) releaseSink();
      }
    };

    // Pointer over the canvas anchors keyboard pastes. Panels and toolbars are
    // siblings of the flow element, so they count as "not over the canvas".
    const onPointerMove = (event) => {
      pointerRef.current = event.target instanceof Element && event.target.closest(FLOW_SELECTOR)
        ? { x: event.clientX, y: event.clientY }
        : null;
    };
    const onPointerOut = (event) => {
      if (!event.relatedTarget) pointerRef.current = null;
    };
    // Clicking the canvas does not collapse an earlier text selection (the
    // canvas is user-select: none). A stale selection would turn ⌘C into a
    // text copy, so a canvas click clears it, as clicking elsewhere would.
    const onPointerDown = (event) => {
      if (!(event.target instanceof Element) || !event.target.closest(FLOW_SELECTOR)) return;
      if (isEditableTarget(event.target)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) selection.removeAllRanges();
    };

    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('copy', onClipboardEvent);
    document.addEventListener('cut', onClipboardEvent);
    document.addEventListener('paste', onClipboardEvent);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('copy', onClipboardEvent);
      document.removeEventListener('cut', onClipboardEvent);
      document.removeEventListener('paste', onClipboardEvent);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [copyIds, cutIds, duplicate, handlePaste, hasTextSelection, releaseSink, routeToSink]);

  return useMemo(() => ({
    copy: (ids) => copyIds(ids, null),
    cut: (ids) => cutIds(ids, null),
    duplicate,
    pasteFromMemory,
    commitPlan,
    canPaste: () => graphClipboardStore.getEntry() !== null,
    hasClipboard,
  }), [commitPlan, copyIds, cutIds, duplicate, hasClipboard, pasteFromMemory]);
}
