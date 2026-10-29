import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert } from 'lucide-react';

import {
  CollaborationConnection,
  CollaborationEditing,
  CollaborationPersistence,
  offlineRemainingMs,
} from '../collaboration/collaborationSession';

function formatCountdown(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatSavedTime(timestamp) {
  const value = new Date(timestamp);
  if (Number.isNaN(value.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(value);
}

function statusContent(session, currentTime) {
  if (session.discardedUnconfirmedChanges) {
    return {
      alert: true,
      warning: 'session-replaced',
      text: 'Connection broke. Some changes got lost. Resumed with latest server version.',
    };
  }
  if (session.editing === CollaborationEditing.BLOCKED) {
    return {
      alert: true,
      text: 'Still offline. Editing is paused. Some changes may exist only in this tab. Keep this tab open while we continue trying to reconnect.',
    };
  }
  if (
    session.connection === CollaborationConnection.DISCONNECTED
    && session.editing === CollaborationEditing.GRACE
  ) {
    const visibleCountdown = formatCountdown(offlineRemainingMs(session, currentTime));
    const announcedCountdown = formatCountdown(
      Math.max(0, (session.editBlockAt ?? 0) - (session.disconnectedAt ?? currentTime)),
    );
    const hasSavedBaseline = session.persistence === CollaborationPersistence.ACCEPTED
      && session.acceptedSequence === 0 && session.appliedSequence === 0 && !session.lastAcceptedAt;
    const prefix = hasSavedBaseline
      ? 'Connection interrupted. Current changes are durable in TypeDB; new edits remain only in this tab until accepted. Keep this tab open. Editing will pause in '
      : "Connection lost, retrying. Don't close this page. Editing will get disabled in ";
    return {
      alert: !hasSavedBaseline,
      warning: hasSavedBaseline ? null : 'connection-lost',
      prefix,
      countdown: visibleCountdown,
      text: `${prefix}${visibleCountdown}.`,
      announcement: `${prefix}${announcedCountdown}.`,
    };
  }
  if (session.persistence === CollaborationPersistence.FAILED) {
    return {
      alert: true,
      warning: 'save-failed',
      text: 'Not saved. Reconnect or try again before closing this page.',
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence !== CollaborationPersistence.ACCEPTED
  ) {
    return {
      alert: false,
      text: session.persistence === CollaborationPersistence.ACCEPTING
        ? 'Saving...'
        : "Not saved yet; don't close this page.",
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence === CollaborationPersistence.ACCEPTED
  ) {
    const savedAt = session.lastAcceptedAt ? formatSavedTime(session.lastAcceptedAt) : null;
    const savedText = session.lastAcceptedAt ? `Saved at ${savedAt}.` : 'Saved.';
    return {
      alert: false,
      text: session.lastAcceptedAt || session.appliedSequence < session.acceptedSequence
        ? savedText
        : 'Current changes are durable in TypeDB.',
    };
  }
  return { alert: false, text: '' };
}

export function CollaborationStatus({ session, now, capacityError = null }) {
  const [clock, setClock] = useState(() => now ?? Date.now());

  useEffect(() => {
    if (now !== undefined) {
      setClock(now);
      return undefined;
    }
    if (
      session.connection !== CollaborationConnection.DISCONNECTED
      || session.editing !== CollaborationEditing.GRACE
    ) {
      return undefined;
    }
    const timer = window.setInterval(() => setClock(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [now, session.connection, session.editing]);

  const content = statusContent(session, now ?? clock);
  const status = (
    <div
      key={content.warning ?? 'status'}
      role={content.alert || capacityError ? 'alert' : 'status'}
      aria-live={content.alert || capacityError ? 'assertive' : 'polite'}
      aria-atomic="true"
      aria-label={[content.announcement ?? content.text, capacityError].filter(Boolean).join(' ') || undefined}
      data-testid="collaboration-status"
      data-accepted-sequence={session.acceptedSequence ?? undefined}
      data-applied-sequence={session.appliedSequence ?? undefined}
      hidden={!content.text && !capacityError}
      className={content.warning
        ? 'pointer-events-auto fixed bottom-2 left-2 z-[1400] flex max-w-[min(32rem,calc(100vw-1rem))] items-start gap-3 rounded-md bg-yellow-100 p-4 text-base leading-6 text-black shadow-lg animate-in fade-in-0 slide-in-from-bottom-8 slide-in-from-left-8 duration-300 ease-out motion-reduce:animate-none'
        : 'fixed bottom-1 left-1 z-20 max-w-[min(44rem,calc(100vw-9rem))] text-xs leading-4 text-slate-500'}
    >
      {content.warning && <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />}
      <div>
        {content.countdown ? (
          <>
            {content.prefix}
            <span aria-hidden="true">{content.countdown}</span>
            .
          </>
        ) : content.text}
        {capacityError && <p>{capacityError}</p>}
      </div>
    </div>
  );
  return content.warning ? createPortal(status, document.body) : status;
}
