import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  confirmKnowledgebaseImport,
  formatTransferIssues,
  getKnowledgebaseImportStatus,
  previewKnowledgebaseImport,
} from '../utils/kbTransferApi';

export const MODE_SCHEMA_ONLY = 'schema_only';
export const MODE_SCHEMA_AND_DATA = 'schema_and_data';
export const STATUS_POLL_MS = 1000;
const MAX_LINES = 10;
/** A status check that answers with one of these can never succeed by repeating it. */
const FINAL_STATUS_CODES = new Set([401, 403, 404, 410]);

const IDLE = Object.freeze({
  stage: 'idle', name: '', mode: MODE_SCHEMA_ONLY, preview: null, operation: null, ready: null, lines: [], note: '',
});

/** True while a request is in flight, or an accepted job is being followed. */
export const LOCKED_STAGES = new Set(['confirming', 'unconfirmed', 'provisioning', 'ready', 'failed']);

function subscribeVisibility(callback) {
  document.addEventListener('visibilitychange', callback);
  return () => document.removeEventListener('visibilitychange', callback);
}

function isAbort(error, signal) {
  return signal.aborted || error?.name === 'AbortError';
}

/** The request may or may not have reached the server, so repeating it is the only way to find out. */
function isUncertain(error) {
  const status = error?.status;
  return typeof status !== 'number' || status >= 500 || status === 408 || status === 429;
}

function problemLines(error, fallback) {
  const lines = formatTransferIssues(error);
  return (Array.isArray(lines) && lines.length > 0 ? lines : [error?.message || fallback]).slice(0, MAX_LINES);
}

/**
 * Create-from-`.kb.yaml` flow shared by the admin page and the team chooser.
 *
 * preview (one request, bound to name, mode and file) → confirm (one request
 * per click, repeated on the same preview ID only when the response was lost)
 * → durable job followed by status checks while the form is visible.
 *
 * Every request carries an abort signal. Changing the file, mode or name,
 * closing the form (unmount) or starting a new request abandons the old one,
 * and a late answer never reaches state or the parent.
 */
export function useKnowledgebaseFileImport({ name, onReady, pollIntervalMs = STATUS_POLL_MS }) {
  const cleanName = (name || '').trim();
  const [file, setFileState] = useState(null);
  const [mode, setModeState] = useState(MODE_SCHEMA_ONLY);
  const [view, setView] = useState(IDLE);
  const visible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState !== 'hidden',
    () => true,
  );

  const controllerRef = useRef(null);
  const stageRef = useRef('idle');
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  });
  useEffect(() => {
    stageRef.current = view.stage;
  }, [view.stage]);
  // The request already in flight, so a repeated click or Enter cannot start a twin.
  const previewKeyRef = useRef(null);

  const abortRequest = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    previewKeyRef.current = null;
  }, []);
  useEffect(() => abortRequest, [abortRequest]);

  // A preview, or the problems found in a file, belong to the name they were made for.
  const nameChanged = ['idle', 'previewing', 'previewed'].includes(view.stage) && view.name !== cleanName;
  const current = nameChanged ? IDLE : view;
  const locked = LOCKED_STAGES.has(current.stage);

  const setFile = useCallback((next) => {
    if (LOCKED_STAGES.has(stageRef.current)) return;
    abortRequest();
    setView(IDLE);
    setFileState(next);
  }, [abortRequest]);

  const setMode = useCallback((next) => {
    if (LOCKED_STAGES.has(stageRef.current)) return;
    abortRequest();
    setView(IDLE);
    setModeState(next);
  }, [abortRequest]);

  const requestPreview = useCallback(async () => {
    if (LOCKED_STAGES.has(stageRef.current) || !cleanName || !file) return;
    const key = previewKeyRef.current;
    if (key && key.name === cleanName && key.file === file && key.mode === mode) return;
    abortRequest();
    const controller = new AbortController();
    controllerRef.current = controller;
    previewKeyRef.current = { name: cleanName, file, mode };
    stageRef.current = 'previewing';
    setView({ ...IDLE, stage: 'previewing', name: cleanName, mode });
    try {
      const preview = await previewKnowledgebaseImport(file, { name: cleanName, mode, signal: controller.signal });
      if (controller.signal.aborted) return;
      setView({ ...IDLE, stage: 'previewed', name: cleanName, mode, preview });
    } catch (error) {
      if (isAbort(error, controller.signal)) return;
      setView({ ...IDLE, name: cleanName, mode, lines: problemLines(error, 'Could not read the file.') });
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        previewKeyRef.current = null;
      }
    }
  }, [abortRequest, cleanName, file, mode]);

  /** Claim the preview. Safe to call again after a lost response: the server returns the same operation. */
  const requestConfirm = useCallback(async () => {
    const stage = stageRef.current;
    if (stage !== 'previewed' && stage !== 'unconfirmed') return;
    const { preview, name: previewedName, mode: previewedMode } = view;
    if (!preview?.preview_id) return;
    abortRequest();
    const controller = new AbortController();
    controllerRef.current = controller;
    // Set synchronously: a second click in the same tick must find the request in flight.
    stageRef.current = 'confirming';
    setView((previous) => ({ ...previous, stage: 'confirming', lines: [], note: '' }));
    try {
      const operation = await confirmKnowledgebaseImport(preview.preview_id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setView((previous) => ({ ...previous, stage: 'provisioning', operation, lines: [], note: '' }));
    } catch (error) {
      if (isAbort(error, controller.signal)) return;
      if (isUncertain(error)) {
        setView((previous) => ({ ...previous, stage: 'unconfirmed', lines: problemLines(error, 'No answer from the server.') }));
      } else {
        // The preview cannot be confirmed (expired, refused): a fresh preview is needed.
        setView({ ...IDLE, name: previewedName, mode: previewedMode, lines: problemLines(error, 'Could not start creation.') });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, [abortRequest, view]);

  const reset = useCallback(() => {
    abortRequest();
    setView(IDLE);
  }, [abortRequest]);

  // Follow the job only while this form is on screen, visible, and for this operation.
  const operationId = view.stage === 'provisioning' ? view.operation?.operation_id : null;
  useEffect(() => {
    if (!operationId || !visible) return undefined;
    const controller = new AbortController();
    let timer = null;
    const { signal } = controller;
    const check = async () => {
      let next = 'again';
      try {
        const status = await getKnowledgebaseImportStatus(operationId, { signal });
        if (signal.aborted) return;
        if (status.status === 'ready' && status.knowledgebase) {
          next = 'stop';
          setView((previous) => ({ ...previous, stage: 'ready', ready: status.knowledgebase, note: '' }));
          onReadyRef.current?.(status.knowledgebase);
        } else if (status.status === 'failed') {
          next = 'stop';
          setView((previous) => ({
            ...previous,
            stage: 'failed',
            lines: [status.failure_message || 'The knowledgebase could not be created.'],
          }));
        } else {
          setView((previous) => ({
            ...previous,
            operation: { ...previous.operation, status: status.status },
            note: '',
          }));
        }
      } catch (error) {
        if (isAbort(error, signal)) return;
        if (FINAL_STATUS_CODES.has(error?.status)) {
          next = 'stop';
          setView((previous) => ({
            ...previous,
            stage: 'failed',
            lines: [...problemLines(error, 'Could not check on the knowledgebase.'), 'Check the knowledgebase list before trying again.'],
          }));
        } else {
          setView((previous) => ({ ...previous, note: 'Could not check progress. Trying again…' }));
        }
      }
      if (next === 'again' && !signal.aborted) timer = setTimeout(check, pollIntervalMs);
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [operationId, visible, pollIntervalMs]);

  return {
    file,
    mode,
    setFile,
    setMode,
    stage: current.stage,
    locked,
    previewedName: current.name,
    preview: current.preview,
    operationStatus: current.operation?.status || '',
    lines: current.lines,
    note: current.note,
    requestPreview,
    requestConfirm,
    reset,
  };
}
