import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import {
  confirmKnowledgebaseImport,
  formatTransferIssues,
  getKnowledgebaseImportStatus,
  previewKnowledgebaseImport,
} from '../utils/kbTransferApi';

const SCHEMA_ONLY = 'schema_only';
const SCHEMA_AND_DATA = 'schema_and_data';

export function KnowledgebaseSchemaSource({ value, onChange, disabled }) {
  const group = useId();
  return (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm" disabled={disabled}>
      <legend className="mb-1 font-medium text-stone-700">Schema source</legend>
      {[['builtin', 'Built-in schema'], ['file', 'From .kb.yaml']].map(([source, label]) => (
        <label key={source} className="flex items-center gap-2">
          <input type="radio" name={group} checked={value === source}
            data-testid={`kb-create-source-${source}`} onChange={() => onChange(source)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function quantity(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function typeRows(types) {
  return Object.entries(types ?? {}).map(([type, definition]) => (
    <li key={type}><strong>{type}</strong>{Object.keys(definition.attributes ?? {}).length > 0
      && `: ${Object.keys(definition.attributes).join(', ')}`}</li>
  ));
}

function ImportPreview({ preview, name }) {
  const { catalogue, counts, skipped, subset_values: vocabulary } = preview;
  const schemaOnly = preview.mode === SCHEMA_ONLY;
  const warnings = preview.warnings?.filter(({ code }) => code !== 'graph_skipped');
  const summary = schemaOnly
    ? `Creates an empty knowledgebase “${name}” with this schema.`
    : `Creates “${name}” with ${quantity(counts.concepts, 'concept')}, ${quantity(counts.arrows, 'arrow')} and ${quantity(counts.wikis, 'wiki page')}.`;
  return (
    <section data-testid="kb-file-preview" aria-label="Import preview" className="grid gap-2 rounded-md border border-stone-300 bg-white p-3 text-sm">
      <h3 className="font-semibold">{preview.schema_name}</h3>
      <p data-testid="kb-file-preview-summary">{summary}</p>
      {schemaOnly && (skipped?.concepts > 0 || skipped?.arrows > 0) && (
        <p data-testid="kb-file-preview-skipped">The file's graph will be skipped: {quantity(skipped.concepts, 'concept')} and {quantity(skipped.arrows, 'arrow')}.</p>
      )}
      <details open className="max-h-44 overflow-auto">
        <summary className="font-medium">Schema and vocabulary</summary>
        <div className="grid gap-1 pl-4">
          <p>Concept types and fields</p><ul>{typeRows(catalogue?.concept_types)}</ul>
          {Object.keys(catalogue?.base_concept_attributes ?? {}).length > 0 && (
            <p>Shared fields: {Object.keys(catalogue.base_concept_attributes).join(', ')}</p>
          )}
          <p>Arrow types and fields</p><ul>{typeRows(catalogue?.arrow_types)}</ul>
          {Array.isArray(vocabulary) && <p>Vocabulary: {vocabulary.join(', ') || 'Empty'}</p>}
        </div>
      </details>
      {warnings?.length > 0 && (
        <ul data-testid="kb-file-warnings" className="list-disc pl-4">
          {warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}
        </ul>
      )}
    </section>
  );
}

/** A preview belongs to exactly one form mount, name, file and mode. */
export function KnowledgebaseFileCreate({ initialName, onReady, onClose, pollIntervalMs = 1000 }) {
  const [name, setName] = useState(initialName || '');
  const [file, setFile] = useState(null);
  const [mode, setMode] = useState(SCHEMA_ONLY);
  const [review, setReview] = useState(null);
  const [phase, setPhase] = useState('idle');
  const [issues, setIssues] = useState([]);
  const operation = useRef(null);
  const pollTimer = useRef(null);
  const cleanName = name.trim();
  const locked = !['idle', 'previewing', 'failed'].includes(phase);
  const cancelRequest = useCallback(() => {
    operation.current?.abort();
    operation.current = null;
    window.clearTimeout(pollTimer.current);
  }, []);
  useLayoutEffect(() => cancelRequest, [cancelRequest]);

  function begin() {
    if (operation.current) return null;
    const controller = new AbortController();
    operation.current = controller;
    return controller;
  }
  const owned = (controller) => operation.current === controller && !controller.signal.aborted;

  function changeInput(change) {
    cancelRequest();
    setReview(null);
    setIssues([]);
    setPhase('idle');
    change();
  }

  async function checkFile(event) {
    event.preventDefault();
    if (locked) return;
    if (!cleanName || !file) {
      setIssues([!cleanName ? 'Enter a knowledgebase name.' : 'Choose a .kb.yaml file.']);
      return;
    }
    const controller = begin();
    if (!controller) return;
    setReview(null);
    setIssues([]);
    setPhase('previewing');
    try {
      const preview = await previewKnowledgebaseImport(file, { name: cleanName, mode, signal: controller.signal });
      if (owned(controller)) setReview(preview);
    } catch (error) {
      if (owned(controller)) setIssues(formatTransferIssues(error));
    } finally {
      if (owned(controller)) {
        operation.current = null;
        setPhase('idle');
      }
    }
  }

  async function poll(controller, operationId) {
    try {
      const status = await getKnowledgebaseImportStatus(operationId, { signal: controller.signal });
      if (!owned(controller)) return;
      if (status.status === 'ready') {
        operation.current = null;
        onReady(status.knowledgebase);
      } else if (status.status === 'failed') {
        operation.current = null;
        setReview(null);
        setIssues([status.failure_message || 'The knowledgebase could not be created.']);
        setPhase('failed');
      } else {
        pollTimer.current = window.setTimeout(() => void poll(controller, operationId), pollIntervalMs);
      }
    } catch {
      if (!owned(controller)) return;
      operation.current = null;
      setPhase('unconfirmed');
    }
  }

  async function confirm() {
    if (!review) return;
    const controller = begin();
    if (!controller) return;
    setIssues([]);
    setPhase('confirming');
    try {
      const { operation_id: operationId } = await confirmKnowledgebaseImport(review.preview_id, { signal: controller.signal });
      if (!owned(controller)) return;
      setPhase('provisioning');
      void poll(controller, operationId);
    } catch (error) {
      if (!owned(controller)) return;
      operation.current = null;
      if (error.status >= 400 && error.status < 500 && error.status !== 429) {
        setReview(null);
        setIssues(formatTransferIssues(error));
        setPhase('idle');
      } else {
        setPhase('unconfirmed');
      }
    }
  }

  return (
    <form className="grid gap-3" onSubmit={checkFile} noValidate>
      <label className="grid gap-1 text-sm font-medium">Name
        <Input data-testid="kb-create-name-input" value={name} disabled={locked} onChange={(event) => changeInput(() => setName(event.target.value))} />
      </label>
      <label className="grid gap-1 text-sm font-medium">Knowledgebase file (.kb.yaml)
        <Input type="file" accept=".kb.yaml" data-testid="kb-file-input" disabled={locked}
          onChange={(event) => changeInput(() => setFile(event.target.files?.[0] ?? null))} />
      </label>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm" disabled={locked}>
        <legend className="mb-1 font-medium">What to import</legend>
        {[[SCHEMA_ONLY, 'Schema only'], [SCHEMA_AND_DATA, 'Schema and data']].map(([id, label]) => (
          <label key={id} className="flex items-center gap-2">
            <input type="radio" name="kb-file-mode" checked={mode === id} onChange={() => changeInput(() => setMode(id))} />
            {label}
          </label>
        ))}
      </fieldset>
      {issues.length > 0 && <ul data-testid="kb-file-errors" role="alert" className="list-disc pl-4 text-sm text-red-800">
        {issues.map((issue, index) => <li key={index}>{issue}</li>)}
      </ul>}
      {review && <ImportPreview preview={review} name={cleanName} />}
      {(phase === 'confirming' || phase === 'provisioning') && (
        <p data-testid="kb-file-status" role="status">Creating “{cleanName}”…</p>
      )}
      {phase === 'unconfirmed' && (
        <p data-testid="kb-file-unconfirmed" role="alert">Creation may not have started, or we lost its status. Try again to check the same import.</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button data-testid="kb-file-close" type="button" variant="outline" onClick={onClose}>{locked ? 'Close' : 'Cancel'}</Button>
        {!locked && !review && <Button data-testid="kb-file-preview-button" type="submit" disabled={phase === 'previewing'}>
          {phase === 'previewing' ? 'Checking…' : 'Preview file'}
        </Button>}
        {review && phase !== 'unconfirmed' && <Button data-testid="kb-file-confirm" type="button" aria-disabled={locked || undefined} onClick={confirm}>
          Create knowledgebase
        </Button>}
        {phase === 'unconfirmed' && <Button data-testid="kb-file-retry" type="button" onClick={confirm}>Try again</Button>}
      </div>
    </form>
  );
}
