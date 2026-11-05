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
 * concepts, so text copied elsewhere or foreign content pasted never drops it.
 * Only its restore, a new graph copy or cut, or logout (`forget`) do.
 */

const CHANNEL_NAME = 'kennisbaas-graph-clipboard';

function defaultCreateChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
}

function isEntry(value) {
  return value !== null && typeof value === 'object'
    && value.payload !== null && typeof value.payload === 'object' && typeof value.payload.id === 'string'
    && typeof value.html === 'string' && typeof value.text === 'string';
}

/**
 * @param {{createChannel?: () => {postMessage: Function, close: Function, onmessage: Function|null} | null}} [options]
 */
export function createGraphClipboardStore({ createChannel = defaultCreateChannel } = {}) {
  let entry = null;
  let cutRecord = null;
  let channel;
  const listeners = new Set();

  const hasPendingCut = () => cutRecord !== null && !cutRecord.consumed;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const ensureChannel = () => {
    if (channel !== undefined) return channel;
    channel = createChannel();
    if (channel) {
      channel.onmessage = ({ data }) => {
        if (data?.type === 'set' && isEntry(data.entry)) {
          entry = data.entry;
          if (cutRecord && cutRecord.payloadId !== entry.payload.id) cutRecord = null;
          emit();
        } else if (data?.type === 'forget' || (data?.type === 'clear' && !hasPendingCut())) {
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
      broadcast({ type: 'set', entry: nextEntry });
      emit();
    },

    setCut(nextEntry, { kbSlug, boundaryRelations, createdAt = null }) {
      entry = nextEntry;
      cutRecord = { payloadId: nextEntry.payload.id, kbSlug, boundaryRelations, createdAt, consumed: false };
      broadcast({ type: 'set', entry: nextEntry });
      emit();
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
      if (hasPendingCut()) return;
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
