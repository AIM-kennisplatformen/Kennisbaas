import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Globe, Loader2 } from 'lucide-react';

import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Hint } from './Hint';
import {
  createPublishAttempt,
  fetchPublication,
  isLiveAttempt,
  isTerminalAttempt,
  reportPublishFailure,
  takeDownPublication,
} from '../utils/publicationApi';

// Polling is bounded: a publish the server abandons ends as `failed` within
// publish_attempt_timeout_seconds (120), so the editor gives up a little later.
const DEFAULT_TIMING = {
  pollInitialMs: 400,
  pollMaxMs: 3000,
  pollTimeoutMs: 150_000,
  // While someone else publishes, look again until their attempt ends.
  backgroundPollMs: 3000,
  // Edits mark the comparison stale; look again once, no sooner than this.
  changeRefreshMs: 5000,
};

const CAPTURE_FAILED = 'CAPTURE_FAILED';

const FAILURE_REASON = {
  CHECKPOINT_MISMATCH: 'The knowledge base changed while it was being captured. Try again.',
  METADATA_CHANGED: 'The name or subsets changed while publishing. Try again.',
  FULL_ACCESS_REQUIRED: 'Publishing needs access to the whole knowledge base.',
  SNAPSHOT_TOO_LARGE: 'This knowledge base is too large to publish.',
  COLLABORATION_UNAVAILABLE: 'The connection to the shared editor is not ready. Try again when it is back.',
  ACCEPTANCE_TIMEOUT: 'The shared editor did not confirm your pending changes in time. Try again.',
  TIMEOUT: 'The shared editor did not answer in time. Try again.',
};

function failureText(code) {
  const reason = FAILURE_REASON[code] || 'Something went wrong. Try again.';
  return `The site was not updated. ${reason}`;
}

function emptyView(kbId) {
  return { kbId, status: null, statusFailed: false, busy: null, message: null, dialog: null, detailsOpen: false };
}

function formatWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function wait(ms) {
  return new Promise((resolve) => { window.setTimeout(resolve, ms); });
}

function captureErrorCode(error) {
  return error?.errorCode || error?.code || CAPTURE_FAILED;
}

function disabledReason({ status, canCapture, foreignAttempt }) {
  if (!status) return 'The publishing status is not known yet.';
  if (!status.publishing_enabled) return 'Publishing is not available for this knowledge base yet.';
  if (!status.can_publish) {
    return 'Publishing needs access to the whole knowledge base. You can open only some of its subsets.';
  }
  if (foreignAttempt) return `${foreignAttempt.user_name || 'Someone'} is publishing. Try again when that ends.`;
  if (!canCapture) return 'Publishing is waiting for the connection to the shared editor.';
  return null;
}

function changesText(status, stale) {
  if (status.state !== 'published') return null;
  if (stale || status.has_unpublished_changes === null || status.has_unpublished_changes === undefined) {
    return { tone: 'unknown', text: 'Whether there are unpublished changes cannot be checked right now.' };
  }
  return status.has_unpublished_changes
    ? { tone: 'changed', text: 'Unpublished changes' }
    : { tone: 'current', text: 'Up to date' };
}

/**
 * Publish, status and take-down for one knowledge base, shown in the editor's
 * top-right chrome.
 *
 * The server owns every fact shown here (address, state, publisher, changes,
 * attempt progress); local click state only decides which request to send.
 * Publishing is: reserve an attempt, send the capture barrier through the
 * collaboration connection (`capturePublication`), report a failed barrier,
 * then poll the status until the attempt ends. Answers that arrive after the
 * editor moved to another knowledge base are dropped.
 *
 * Props:
 * - kbId: immutable knowledge base id.
 * - capturePublication(attemptId): resolves once the server captured the
 *   state; rejects with `errorCode` when it could not.
 * - canCapture: false while the collaboration connection cannot take a capture.
 * - subscribeToChanges(listener) -> unsubscribe: called on any document edit.
 * - timing: overrides of DEFAULT_TIMING.
 */
export function PublishControl({
  kbId,
  capturePublication,
  canCapture = true,
  subscribeToChanges = null,
  timing = null,
}) {
  const t = useMemo(() => ({ ...DEFAULT_TIMING, ...timing }), [timing]);
  const [state, setState] = useState(() => emptyView(kbId));
  const view = state.kbId === kbId ? state : emptyView(kbId);
  const { status, statusFailed, busy, message, dialog, detailsOpen } = view;
  const [copied, setCopied] = useState(false);

  // The knowledge base this control currently serves; async work compares
  // against it before touching state.
  const ownerRef = useRef(null);
  const requestRef = useRef(0);

  useEffect(() => {
    ownerRef.current = { kbId };
    return () => { ownerRef.current = null; };
  }, [kbId]);

  const update = useCallback((forKb, patch) => {
    if (ownerRef.current?.kbId !== forKb) return;
    setState((previous) => (previous.kbId === forKb
      ? { ...previous, ...patch }
      : { ...emptyView(forKb), ...patch }));
  }, []);

  const owns = useCallback((forKb) => ownerRef.current?.kbId === forKb, []);

  /** Fetch the status; resolves it (or null when it could not be read). */
  const refresh = useCallback(async () => {
    const forKb = kbId;
    const request = ++requestRef.current;
    try {
      const value = await fetchPublication(forKb);
      if (!owns(forKb)) return null;
      if (request === requestRef.current) update(forKb, { status: value, statusFailed: false });
      return value;
    } catch {
      if (owns(forKb) && request === requestRef.current) update(forKb, { statusFailed: true });
      return null;
    }
  }, [kbId, owns, update]);

  // On mount and whenever the editor opens another knowledge base.
  useEffect(() => {
    if (kbId) refresh();
  }, [kbId, refresh]);

  // On window focus.
  useEffect(() => {
    const onFocus = () => { refresh(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  // After edits: one coalesced look, never on the keystroke path.
  useEffect(() => {
    if (!subscribeToChanges) return undefined;
    let timer = null;
    const unsubscribe = subscribeToChanges(() => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        refresh();
      }, t.changeRefreshMs);
    });
    return () => {
      unsubscribe?.();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [subscribeToChanges, refresh, t.changeRefreshMs]);

  const foreignAttempt = !busy && isLiveAttempt(status?.attempt) ? status.attempt : null;

  // Someone else's publish: keep looking until it ends.
  useEffect(() => {
    if (!foreignAttempt) return undefined;
    const timer = window.setTimeout(() => { refresh(); }, t.backgroundPollMs);
    return () => window.clearTimeout(timer);
  }, [foreignAttempt, view, refresh, t.backgroundPollMs]);

  const reason = disabledReason({ status, canCapture: canCapture && typeof capturePublication === 'function', foreignAttempt });

  /** Poll until the attempt ends. Resolves its final record, or a marker when that cannot be known. */
  const awaitAttempt = useCallback(async (forKb, attemptId) => {
    const deadline = Date.now() + t.pollTimeoutMs;
    let delay = t.pollInitialMs;
    let failures = 0;
    while (Date.now() < deadline) {
      await wait(delay);
      if (!owns(forKb)) return null;
      const value = await refresh();
      if (!owns(forKb)) return null;
      if (value === null) {
        failures += 1;
        if (failures >= 5) return { status: 'unknown' };
      } else {
        failures = 0;
        const attempt = value.attempt;
        if (!attempt || attempt.attempt_id !== attemptId) return { status: 'unknown' };
        if (isTerminalAttempt(attempt)) return attempt;
      }
      delay = Math.min(delay * 1.6, t.pollMaxMs);
    }
    return { status: 'unknown' };
  }, [owns, refresh, t.pollInitialMs, t.pollMaxMs, t.pollTimeoutMs]);

  const publish = useCallback(async (confirmPublic) => {
    const forKb = kbId;
    update(forKb, { busy: 'publishing', message: null });

    let attemptId;
    try {
      const created = await createPublishAttempt(forKb, { confirmPublic });
      if (!owns(forKb)) return;
      attemptId = created.attempt_id;
      update(forKb, { status: created.publication, statusFailed: false });
    } catch (error) {
      if (!owns(forKb)) return;
      if (error.code === 'CONFIRMATION_REQUIRED') {
        update(forKb, { busy: null, dialog: 'publish' });
        await refresh();
      } else if (error.code === 'PUBLISH_IN_PROGRESS') {
        const current = await refresh();
        const who = isLiveAttempt(current?.attempt) ? current.attempt.user_name || 'Someone' : 'Someone';
        update(forKb, {
          busy: null,
          detailsOpen: true,
          message: { kind: 'info', text: `${who} is publishing. Try again when that ends.` },
        });
      } else {
        update(forKb, {
          busy: null,
          detailsOpen: true,
          message: { kind: 'error', text: error.message || 'The site was not updated. Try again.' },
        });
      }
      return;
    }

    let captureCode = null;
    try {
      const result = await capturePublication(attemptId);
      if (result?.status === 'error') throw Object.assign(new Error('Capture failed'), { errorCode: result.errorCode });
    } catch (error) {
      captureCode = captureErrorCode(error);
      try {
        // Fails the attempt only while it is still reserved. A capture the
        // backend already accepted (e.g. the barrier timed out while the
        // backend was reading) keeps going, so the outcome below decides.
        await reportPublishFailure(forKb, attemptId, captureCode);
      } catch {
        // The server abandons the attempt by itself when it expires.
      }
      if (!owns(forKb)) return;
    }

    const outcome = await awaitAttempt(forKb, attemptId);
    if (!outcome || !owns(forKb)) return;
    if (outcome.status === 'succeeded') {
      update(forKb, { busy: null, detailsOpen: true, message: { kind: 'success', text: 'Published. The site shows the state captured when you pressed Publish.' } });
    } else if (outcome.status === 'failed') {
      update(forKb, { busy: null, detailsOpen: true, message: { kind: 'error', text: failureText(outcome.error_code || captureCode) } });
    } else if (outcome.status === 'cancelled') {
      update(forKb, { busy: null, detailsOpen: true, message: { kind: 'error', text: 'The site was not updated. Publishing was cancelled, for instance by a take down.' } });
    } else if (captureCode) {
      update(forKb, { busy: null, detailsOpen: true, message: { kind: 'error', text: failureText(captureCode) } });
      await refresh();
    } else {
      update(forKb, { busy: null, detailsOpen: true, message: { kind: 'info', text: 'It could not be confirmed that publishing finished. The status shown is the latest known.' } });
    }
  }, [awaitAttempt, capturePublication, kbId, owns, refresh, update]);

  const takeDown = useCallback(async () => {
    const forKb = kbId;
    update(forKb, { busy: 'taking-down', dialog: null, message: null });
    try {
      const next = await takeDownPublication(forKb);
      update(forKb, {
        busy: null,
        status: next,
        statusFailed: false,
        detailsOpen: true,
        message: { kind: 'success', text: 'The site is taken down and shows Under construction again.' },
      });
    } catch (error) {
      update(forKb, {
        busy: null,
        detailsOpen: true,
        message: { kind: 'error', text: `The site was not taken down. ${error.message || 'Try again.'}` },
      });
    }
  }, [kbId, update]);

  const onPublishClick = () => {
    if (!status) return;
    if (status.requires_confirmation) {
      update(kbId, { dialog: 'publish' });
    } else {
      publish(false);
    }
  };

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(status.public_url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      update(kbId, { message: { kind: 'error', text: 'The address could not be copied. Select it and copy it by hand.' } });
    }
  };

  if (!kbId) return null;

  const published = status?.state === 'published';
  const publishing = busy === 'publishing' || foreignAttempt !== null;
  const changes = status ? changesText(status, statusFailed) : null;
  const stateLabel = !status
    ? (statusFailed ? 'Status unavailable' : 'Checking…')
    : (published ? 'Published' : 'Under construction');
  const publishDisabled = Boolean(reason) || busy !== null;

  return (
    <section
      data-testid="publish-control"
      aria-label="Publishing"
      className="flex items-center gap-1 rounded-xl border border-slate-300 bg-white/95 p-1 shadow-lg backdrop-blur-sm"
    >
      <Popover open={detailsOpen} onOpenChange={(open) => update(kbId, { detailsOpen: open })}>
        <Hint label="Public address and publishing status" side="bottom" describes={false}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="publish-status-trigger"
              disabled={!status && !statusFailed}
              className="flex h-8 items-center gap-2 rounded-lg px-2 text-sm font-medium text-slate-800 outline-none hover:bg-slate-100 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
            >
              <Globe className="size-4 text-slate-500" aria-hidden="true" />
              <span>{stateLabel}</span>
              {changes?.tone === 'changed' && (
                <>
                  <span aria-hidden="true" className="size-2 rounded-full bg-amber-500" />
                  <span className="sr-only">Unpublished changes</span>
                </>
              )}
            </button>
          </PopoverTrigger>
        </Hint>
        <PopoverContent
          data-testid="publish-details"
          align="end"
          sideOffset={10}
          className="w-96 max-w-[calc(100vw-2rem)] space-y-3 text-sm"
        >
          {statusFailed && (
            <p role="alert" className="text-xs text-amber-700">
              The publishing status could not be refreshed.{' '}
              <button type="button" className="underline" onClick={() => { refresh(); }}>Try again</button>
            </p>
          )}
          {status && (
            <>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Public address</p>
                <div className="mt-1 flex items-center gap-1">
                  <a
                    data-testid="publish-url"
                    href={status.public_url}
                    className="min-w-0 flex-1 break-all text-slate-900 underline"
                  >
                    {status.public_url}
                  </a>
                  <Hint label={copied ? 'Copied' : 'Copy the public address'} side="top">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Copy the public address" onClick={copyAddress}>
                      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                    </Button>
                  </Hint>
                </div>
                {!published && (
                  <p className="mt-1 text-xs text-slate-500">
                    Until you publish, this address shows an Under construction page with the knowledge base name only.
                  </p>
                )}
              </div>
              <p data-testid="publish-last" className="text-slate-700">
                {status.last_published_at
                  ? (
                    <>
                      Last published{status.last_published_by ? ` by ${status.last_published_by}` : ''}{' '}
                      <time dateTime={status.last_published_at}>{formatWhen(status.last_published_at)}</time>
                    </>
                  )
                  : 'Not published yet.'}
              </p>
              {changes && (
                <p
                  data-testid="publish-changes"
                  data-tone={changes.tone}
                  className={changes.tone === 'changed' ? 'font-medium text-amber-700' : 'text-slate-700'}
                >
                  {changes.text}
                </p>
              )}
              {publishing && (
                <p data-testid="publish-progress" role="status" className="flex items-center gap-2 text-slate-700">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  {busy === 'publishing' ? 'Publishing…' : `${foreignAttempt.user_name || 'Someone'} is publishing…`}
                </p>
              )}
              {reason && busy === null && (
                <p data-testid="publish-reason" className="text-xs text-slate-600">{reason}</p>
              )}
            </>
          )}
          {message && (
            <p
              data-testid="publish-message"
              role={message.kind === 'error' ? 'alert' : 'status'}
              className={message.kind === 'error' ? 'text-rose-700' : 'text-slate-800'}
            >
              {message.text}
            </p>
          )}
          {status?.can_take_down && published && (
            <div className="border-t border-slate-200 pt-3">
              <Hint label="Take the site down" detail="Readers see Under construction again. Publish again to bring it back." side="bottom" describes>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => update(kbId, { dialog: 'takedown', detailsOpen: false })}
                >
                  Take down
                </Button>
              </Hint>
            </div>
          )}
        </PopoverContent>
      </Popover>

      <Hint
        label={reason || 'Publish this knowledge base'}
        detail={reason ? null : 'Captures everything shared now, including your pending changes.'}
        side="bottom"
        describes
      >
        <span className="inline-flex" tabIndex={publishDisabled && busy === null ? 0 : undefined}>
          <Button
            type="button"
            size="sm"
            data-testid="publish-button"
            disabled={publishDisabled}
            onClick={onPublishClick}
          >
            {busy === 'publishing' ? 'Publishing…' : 'Publish'}
          </Button>
        </span>
      </Hint>

      <Dialog open={dialog === 'publish'} onOpenChange={(open) => { if (!open) update(kbId, { dialog: null }); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Make this knowledge base public?</DialogTitle>
            <DialogDescription>
              Publishing makes the whole knowledge base publicly readable at {status?.public_url}.
              Anyone with the address can read every concept, relation and wiki page as they are now,
              without an account.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => update(kbId, { dialog: null })}>Cancel</Button>
            <Button
              type="button"
              onClick={() => {
                update(kbId, { dialog: null });
                publish(true);
              }}
            >
              Publish and make public
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === 'takedown'} onOpenChange={(open) => { if (!open) update(kbId, { dialog: null }); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take this site down?</DialogTitle>
            <DialogDescription>
              Readers see Under construction instead of the knowledge base, and any publish in progress is cancelled.
              The published version cannot be restored: to bring the site back, someone with access to the whole
              knowledge base has to publish the current state again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => update(kbId, { dialog: null })}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={takeDown}>Take down site</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
