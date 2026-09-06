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
    const prefix = 'Connection interrupted. Changes are currently stored only in this tab. Keep this tab open. Editing will pause in ';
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
      text: 'Connection restored, but saving is not confirmed. Keep this tab open. We are still trying to save your changes.',
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence !== CollaborationPersistence.CONFIRMED
  ) {
    return {
      alert: false,
      text: 'Connection restored. Checking pending changes...',
    };
  }
  if (
    session.connection === CollaborationConnection.CONNECTED
    && session.persistence === CollaborationPersistence.CONFIRMED
    && session.lastDurablyConfirmedAt
  ) {
    return {
      alert: false,
      text: `All changes saved. Changes were saved at ${formatSavedTime(session.lastDurablyConfirmedAt)}.`,
    };
  }
  return { alert: false, text: '' };
}

export function CollaborationStatus({ session, now }) {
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
      role={content.alert ? 'alert' : 'status'}
      aria-live={content.alert ? 'assertive' : 'polite'}
      aria-atomic="true"
      aria-label={(content.announcement ?? content.text) || undefined}
      data-testid="collaboration-status"
      hidden={!content.text}
      className="fixed bottom-4 left-1/2 z-20 max-w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 rounded-md border border-slate-300 bg-white/95 px-4 py-2 text-sm leading-5 text-slate-800 shadow-sm"
    >
      {content.countdown ? (
        <>
          {content.prefix}
          <span aria-hidden="true">{content.countdown}</span>
          .
        </>
      ) : content.text}
    </div>
  );
}
