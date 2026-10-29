import { useEffect, useState } from 'react';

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
      text: 'The editing session changed. Changes made while disconnected could not be saved. The current server version has been loaded.',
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
    const prefix = session.persistence === CollaborationPersistence.ACCEPTED
      ? session.acceptedSequence === 0 && session.appliedSequence === 0 && !session.lastAcceptedAt
        ? 'Connection interrupted. Current changes are durable in TypeDB; new edits remain only in this tab until accepted. Keep this tab open. Editing will pause in '
        : 'Connection interrupted. Previously accepted changes are safe in the journal; new edits remain only in this tab until accepted. Keep this tab open. Editing will pause in '
      : 'Connection interrupted. Unconfirmed changes may exist only in this tab. Keep this tab open. Editing will pause in ';
    return {
      alert: false,
      prefix,
      countdown: visibleCountdown,
      text: `${prefix}${visibleCountdown}.`,
      announcement: `${prefix}${announcedCountdown}.`,
    };
  }
  if (session.persistence === CollaborationPersistence.FAILED) {
    return {
      alert: true,
      text: 'Changes are not durably accepted. Keep this tab open. Reconnect or try again before leaving.',
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence !== CollaborationPersistence.ACCEPTED
  ) {
    return {
      alert: false,
      text: session.persistence === CollaborationPersistence.ACCEPTING
        ? 'Accepting changes into the durable journal...'
        : 'Changes are waiting for durable journal acceptance. Keep this tab open.',
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence === CollaborationPersistence.ACCEPTED
  ) {
    const accepted = session.lastAcceptedAt
      ? `Changes durably accepted at ${formatSavedTime(session.lastAcceptedAt)}`
      : 'Changes durably accepted';
    return {
      alert: false,
      text: session.appliedSequence < session.acceptedSequence
        ? `${accepted}. TypeDB is still catching up (applied ${session.appliedSequence} of ${session.acceptedSequence}). You can leave; direct database readers may see older values.`
        : session.lastAcceptedAt
          ? `${accepted} and applied to TypeDB (sequence ${session.appliedSequence}).`
          : `Current changes are durable in TypeDB (sequence ${session.appliedSequence}).`,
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
  return (
    <div
      role={content.alert || capacityError ? 'alert' : 'status'}
      aria-live={content.alert || capacityError ? 'assertive' : 'polite'}
      aria-atomic="true"
      aria-label={[content.announcement ?? content.text, capacityError].filter(Boolean).join(' ') || undefined}
      data-testid="collaboration-status"
      data-accepted-sequence={session.acceptedSequence ?? undefined}
      data-applied-sequence={session.appliedSequence ?? undefined}
      hidden={!content.text && !capacityError}
      className="fixed bottom-4 left-1/2 z-20 max-w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 rounded-md border border-slate-300 bg-white/95 px-4 py-2 text-sm leading-5 text-slate-800 shadow-sm"
    >
      {content.countdown ? (
        <>
          {content.prefix}
          <span aria-hidden="true">{content.countdown}</span>
          .
        </>
      ) : content.text}
      {capacityError && <p>{capacityError}</p>}
    </div>
  );
}
