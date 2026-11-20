/**
 * In-memory graph clipboard.
 *
 * The system clipboard is the source of truth for ⌘V, but a web page cannot
 * read it without a permission prompt. This store mirrors the last
 * Kennisbaas copy so the context menu's "Paste Here" works without one, and
 * holds the cut record that lets the first paste of a cut restore the
 * originals. Same-origin tabs share the latest copy over a BroadcastChannel;
 * the cut record never leaves the tab that cut.
 *
 * A pending (not yet restored) cut is the only remaining copy of deleted
 * concepts, so text copied elsewhere, foreign content pasted, or other
 * concepts pasted from the system clipboard, here or in another tab, never
 * drop it. Only its restore, a new graph copy or cut, or logout (`forget`) do.
 */

import { extractClipboardPayload } from './graphClipboardFormat';

const CHANNEL_NAME = 'kennisbaas-graph-clipboard';

function defaultCreateChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
}

/**
 * An entry from another tab (perhaps another build) is untrusted: accept it
 * only when its HTML validates under the same payload id, and keep the
 * validated payload rather than the one it was sent with.
 */
function validatedEntry(value) {
  if (value === null || typeof value !== 'object' || typeof value.html !== 'string') return null;
  const result = extractClipboardPayload(value.html);
  if (result.status !== 'ok' || result.payload.id !== value.payload?.id) return null;
  return { payload: result.payload, html: value.html, text: typeof value.text === 'string' ? value.text : '' };
}

/**
 * @param {{createChannel?: () => {postMessage: Function, close: Function, onmessage: Function|null} | null}} [options]
 */
export function createGraphClipboardStore({ createChannel = defaultCreateChannel } = {}) {
  let entry = null;
  let cutRecord = null;
  // A copy that never reached the system clipboard: foreign pastes keep it.
  let protectedPayloadId = null;
  let channel;
  const listeners = new Set();

  const hasPendingCut = () => cutRecord !== null && !cutRecord.consumed;
  const isKept = () => hasPendingCut() || (entry !== null && entry.payload.id === protectedPayloadId);

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const ensureChannel = () => {
    if (channel !== undefined) return channel;
    channel = createChannel();
    if (channel) {
      channel.onmessage = ({ data }) => {
        const received = data?.type === 'set' || data?.type === 'pasted' ? validatedEntry(data.entry) : null;
        if (received) {
          // Another tab only pasted it: mirror it unless this tab keeps something.
          if (data.type === 'pasted' && isKept()) return;
          entry = received;
          protectedPayloadId = null;
          if (cutRecord && cutRecord.payloadId !== entry.payload.id) cutRecord = null;
          emit();
        } else if (data?.type === 'forget' || (data?.type === 'clear' && !isKept())) {
          entry = null;
          cutRecord = null;
          emit();
        }
      };
    }
    return channel;
  };

  const broadcast = (message) => {
    try {
      ensureChannel()?.postMessage(message);
    } catch {
      // A closed or unavailable channel only costs cross-tab convenience.
    }
  };

  return {
    /** @returns {{payload: object, html: string, text: string} | null} */
    getEntry() {
      ensureChannel();
      return entry;
    },

    /** @returns {{payloadId: string, kbSlug: string, boundaryRelations: object[], createdAt: object|null, consumed: boolean} | null} */
    getCutRecord() {
      return cutRecord;
    },

    setCopy(nextEntry) {
      entry = nextEntry;
      cutRecord = null;
      protectedPayloadId = null;
      broadcast({ type: 'set', entry: nextEntry });
      emit();
    },

    setCut(nextEntry, { kbSlug, boundaryRelations, createdAt = null }) {
      entry = nextEntry;
      protectedPayloadId = null;
      cutRecord = { payloadId: nextEntry.payload.id, kbSlug, boundaryRelations, createdAt, consumed: false };
      broadcast({ type: 'set', entry: nextEntry });
      emit();
    },

    /**
     * Concepts pasted from the system clipboard that this tab did not copy:
     * mirror them for Paste Here, here and in other tabs, except where a
     * pending cut or a copy that never reached the system clipboard must stay.
     */
    rememberPasted(nextEntry) {
      broadcast({ type: 'pasted', entry: nextEntry });
      if (isKept()) return;
      entry = nextEntry;
      cutRecord = null;
      protectedPayloadId = null;
      emit();
    },

    /** Keep the current entry through foreign pastes: it never reached the system clipboard. */
    protect(payloadId) {
      if (entry?.payload.id === payloadId) protectedPayloadId = payloadId;
    },

    consumeCut(payloadId) {
      if (cutRecord?.payloadId === payloadId) cutRecord = { ...cutRecord, consumed: true };
    },

    /**
     * The system clipboard moved on (text copied, foreign content pasted):
     * forget the clipboard here and in every other tab, except a pending cut.
     */
    clear() {
      broadcast({ type: 'clear' });
      if (isKept()) return;
      const hadContent = entry !== null || cutRecord !== null;
      entry = null;
      cutRecord = null;
      if (hadContent) emit();
    },

    /** Logout: forget everything, a pending cut included, here and in other tabs. */
    forget() {
      const hadContent = entry !== null || cutRecord !== null;
      entry = null;
      cutRecord = null;
      protectedPayloadId = null;
      broadcast({ type: 'forget' });
      if (hadContent) emit();
    },

    subscribe(listener) {
      ensureChannel();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    dispose() {
      channel?.close();
      channel = null;
      listeners.clear();
    },
  };
}

/** The tab's clipboard. Cleared on logout. */
export const graphClipboardStore = createGraphClipboardStore();
