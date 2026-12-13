import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';

const MAX_WARNINGS_SHOWN = 5;

function countOf(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function listOf({ concepts, arrows, wikis }) {
  const parts = [countOf(concepts, 'concept'), countOf(arrows, 'arrow'), ...(wikis > 0 ? [countOf(wikis, 'wiki')] : [])];
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

function warningText(warning) {
  return typeof warning === 'string' ? warning : warning?.message || warning?.code || 'The file has a warning.';
}

function ReadyReview({ review, canMutate, dismiss, confirm }) {
  const { warnings } = review;
  const checking = review.phase === 'checking';
  return (
    <>
      <DialogHeader>
        <DialogTitle>Import YAML fragment</DialogTitle>
        <DialogDescription className="break-words">
          Add {listOf(review.counts)} from <strong className="font-medium">{review.name}</strong> to this knowledgebase.
          Existing concepts and arrows will not be replaced.
        </DialogDescription>
      </DialogHeader>
      {review.renames.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2 text-sm">
          <p className="font-medium">Titles that will change</p>
          <ul data-testid="graph-yaml-import-renames" className="max-h-40 list-disc overflow-auto break-words pl-5">
            {review.renames.map(({ id, from, to }) => <li key={id}>{from} → {to}</li>)}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2 text-sm">
          <p className="font-medium">Warnings</p>
          <ul data-testid="graph-yaml-import-warnings" className="max-h-40 list-disc overflow-auto break-words pl-5">
            {warnings.slice(0, MAX_WARNINGS_SHOWN).map((warning, index) => <li key={index}>{warningText(warning)}</li>)}
            {warnings.length > MAX_WARNINGS_SHOWN && <li>and {warnings.length - MAX_WARNINGS_SHOWN} more</li>}
          </ul>
        </div>
      )}
      {(review.message || !canMutate) && (
        <p role="alert" data-testid="graph-yaml-import-message" className="text-sm text-destructive">
          {!canMutate ? 'Editing is paused.' : review.message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" data-testid="graph-yaml-import-cancel" onClick={dismiss}>Cancel</Button>
        <Button
          type="button"
          data-testid="graph-yaml-import-confirm"
          disabled={!canMutate || review.phase !== 'ready'}
          onClick={confirm}
        >
          {checking ? 'Importing…' : 'Import fragment'}
        </Button>
      </DialogFooter>
    </>
  );
}

function RefusedImport({ review, dismiss }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Import YAML fragment</DialogTitle>
        <DialogDescription className="break-words">
          <strong className="font-medium">{review.name}</strong> can&apos;t be imported.
        </DialogDescription>
      </DialogHeader>
      <ul role="alert" data-testid="graph-yaml-import-issues" className="max-h-60 list-disc overflow-auto break-words pl-5 text-sm text-destructive">
        {review.issues.map((issue, index) => <li key={index}>{issue}</li>)}
      </ul>
      <DialogFooter>
        <Button type="button" variant="outline" data-testid="graph-yaml-import-cancel" onClick={dismiss}>Close</Button>
      </DialogFooter>
    </>
  );
}

export function GraphYamlImport({ inputRef, readFile, review, dismiss, confirm, canMutate }) {
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".kb.yaml,.yaml,.yml,application/yaml"
        data-testid="graph-fragment-file"
        hidden
        onChange={readFile}
      />
      <Dialog open={review !== null} onOpenChange={(open) => { if (!open) dismiss(); }}>
        {review && (
          <DialogContent showCloseButton={false} data-testid="graph-yaml-import-dialog">
            {review.kind === 'error'
              ? <RefusedImport review={review} dismiss={dismiss} />
              : <ReadyReview review={review} canMutate={canMutate} dismiss={dismiss} confirm={confirm} />}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
