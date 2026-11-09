import { toBase64 } from 'lib0/buffer';
import { uuidv4 } from 'lib0/random';
import { isSameCollaborationAccount } from './collaborationSession.js';

const documents = new WeakMap();
const retiredDocuments = new WeakSet();
const MAX_PENDING_INPUTS = 10_000;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const sameOwner = (first, second) => first && second
  && first.knowledgebase === second.knowledgebase && first.token === second.token && first.localOnly === second.localOnly;
const ok = () => ({ status: 'ok' });

function settle(state, waiter, result) {
  clearTimeout(waiter.timeout);
  state.waiters.delete(waiter);
  waiter.resolve(result);
}

function hasCapacity(state) {
  return state.inputs.size < MAX_PENDING_INPUTS && state.bytes < MAX_PENDING_BYTES;
}

function notifyCapacity(state) {
  const available = hasCapacity(state);
  if (available === state.available) return;
  state.available = available;
  state.onInputCapacity?.(available);
}

function pruneRawPrefix(state, sequence) {
  for (const [id, input] of state.inputs) {
    if (id > sequence) break;
    if (input.kind !== 'raw') continue;
    state.inputs.delete(id);
    state.bytes -= input.bytes;
  }
  notifyCapacity(state);
}

function sendEntry(state, handle, entry) {
  if (!handle.active || state.current !== handle || !state.ownerIsCurrent(state.owner) || entry.errorCode) return false;
  if (entry.sentEpoch === handle.epoch) return true;
  if (handle.provider.configuration?.websocketProvider?.webSocket?.readyState !== 1) return false;
  try {
    if (entry.kind === 'raw') handle.rawUpdate(entry.update, null);
    else handle.provider.sendStateless(entry.json);
    entry.sentEpoch = handle.epoch;
    return true;
  } catch {
    // No processed response means the original input remains replayable.
    entry.sentEpoch = null;
    return false;
  }
}

function sendInputs(state, handle) {
  for (const entry of state.inputs.values()) {
    if (!sendEntry(state, handle, entry)) break;
  }
}

function arm(state, handle) {
  if (!handle) { state.armed = true; return; }
  if (handle.intercepted) return;
  const provider = handle.provider;
  const rawUpdate = provider.boundDocumentUpdateHandler;
  const startSync = provider.startSync;
  if (typeof rawUpdate !== 'function' || typeof startSync !== 'function') {
    throw new Error('The provider does not support guarded graph command transport');
  }
  state.armed = true;
  handle.rawUpdate = rawUpdate;
  handle.originalStartSync = startSync;
  handle.hadOwnStartSync = Object.hasOwn(provider, 'startSync');
  state.document.off('update', rawUpdate);
  handle.startSync = function (...args) {
    if (handle.active && state.current === handle && state.ownerIsCurrent(state.owner)) {
      handle.epoch = ++state.nextEpoch;
      for (const entry of state.pending.values()) {
        if (entry.errorCode !== 'COMMAND_CAPACITY_EXCEEDED') entry.errorCode = null;
      }
      sendInputs(state, handle);
    }
    return startSync.apply(this, args);
  };
  provider.startSync = handle.startSync;
  handle.intercepted = true;
}

function createState(document) {
  const state = {
    document, metadata: new WeakMap(), pending: new Map(), inputs: new Map(), nextInput: 0,
    waiters: new Set(), bytes: 0, available: true, onInputCapacity: null,
    owner: null, generation: null, ownerIsCurrent: () => false, current: null, armed: false, nextEpoch: 0,
  };
  state.update = (update, origin, _document, transaction) => {
    if (!transaction.local) {
      if (state.armed && state.current?.active && state.ownerIsCurrent(state.owner)) state.current.rawUpdate(update, origin);
      return;
    }
    const metadata = state.metadata.get(transaction);
    state.metadata.delete(transaction);
    // A real wiki contribution keeps its binding's ordinary SDK path. The
    // server captures one atomic wiki-edit, including any related graph effects.
    const wikiChanged = metadata && (transaction.changedParentTypes.has(origin?.root)
      || [...metadata.targets].some((id) => {
        const root = document.share.get(`wiki-root-${id}`);
        return root && transaction.changedParentTypes.has(root);
      }));
    if (!metadata || wikiChanged) {
      // Keep only data bytes, never binding/provider origins. The original SDK
      // listener still sends unguarded work; this copy is its unreceived prefix.
      const entry = { kind: 'raw', sequence: ++state.nextInput, update, bytes: update.byteLength,
        sentEpoch: state.armed ? null : state.current?.epoch ?? null };
      state.inputs.set(entry.sequence, entry);
      state.bytes += entry.bytes;
      try {
        if (state.armed && state.current?.active && state.ownerIsCurrent(state.owner)) {
          state.current.rawUpdate(update, origin);
          entry.sentEpoch = state.current.epoch;
        }
      } finally {
        notifyCapacity(state);
      }
      return;
    }
    if (!sameOwner(metadata.owner, state.owner)) return;
    const frame = Object.freeze({
      type: 'changes-command', request_id: uuidv4(), room_generation: state.generation,
      command_id: uuidv4(), command_kind: metadata.kind,
      target_ids: Object.freeze([...metadata.targets].sort()), update: toBase64(update),
    });
    const json = JSON.stringify(frame);
    const bytes = encoder.encode(json).byteLength;
    const entry = { kind: 'command', sequence: ++state.nextInput, frame, json, bytes, sentEpoch: null, errorCode: null };
    state.pending.set(frame.command_id, entry);
    state.inputs.set(entry.sequence, entry);
    state.bytes += bytes;
    // Keep the one applied transaction if it crosses the budget; never discard
    // its identity. Subsequent guarded writes are refused until work drains.
    if (bytes > MAX_PENDING_BYTES) entry.errorCode = 'COMMAND_CAPACITY_EXCEEDED';
    notifyCapacity(state);
    if (state.current) sendInputs(state, state.current);
  };
  state.destroy = () => {
    state.current?.dispose();
    for (const waiter of [...state.waiters]) settle(state, waiter, null);
    state.pending.clear();
    state.inputs.clear();
    state.onInputCapacity = null;
    state.bytes = 0;
    state.owner = null;
    state.ownerIsCurrent = () => false;
    document.off('update', state.update);
    document.off('destroy', state.destroy);
    documents.delete(document);
    retiredDocuments.add(document);
  };
  document.on('update', state.update);
  document.on('destroy', state.destroy);
  documents.set(document, state);
  return state;
}

/** Detach runtime capture without destroying outgoing content held by callers. */
export function retireGraphCommandDocument(document) {
  const state = documents.get(document);
  if (state) state.destroy();
  else retiredDocuments.add(document);
}

/** Execute the existing guarded mutation without replacing an outer binding origin. */
export function runGraphCommand(document, descriptor, mutation) {
  if (!document || retiredDocuments.has(document)) return false;
  const state = documents.get(document);
  if (!state) return mutation() !== false; // Local/actorless work has no socket ownership.
  if (!state.ownerIsCurrent(state.owner) || !hasCapacity(state)) return false;
  arm(state, state.current);
  let accepted = false;
  document.transact((transaction) => {
    accepted = mutation() !== false;
    if (!accepted || descriptor.isEffective?.() === false) return;
    let metadata = state.metadata.get(transaction);
    if (!metadata) {
      metadata = { kind: descriptor.kind, targets: new Set(), owner: state.owner };
      state.metadata.set(transaction, metadata);
    }
    // Nested graph helpers within one existing transaction share its command.
    for (const id of descriptor.targets) metadata.targets.add(String(id));
  });
  return accepted;
}

/** Queued bytes belong to account + KB/mode + generation, not credential lifetime. */
export function attachGraphCommandTransport({ document, provider, owner, generation, ownerIsCurrent, onInputCapacity = null }) {
  const state = documents.get(document) ?? createState(document);
  state.current?.dispose();
  if (!isSameCollaborationAccount(state.owner, owner)
    || state.owner.knowledgebase !== owner.knowledgebase || state.owner.localOnly !== owner.localOnly
    || state.generation !== generation) {
    for (const waiter of [...state.waiters]) settle(state, waiter, null);
    state.pending.clear();
    state.inputs.clear();
    state.nextInput = 0;
    state.bytes = 0;
  }
  state.owner = { ...owner };
  state.generation = generation;
  state.ownerIsCurrent = ownerIsCurrent;
  state.onInputCapacity = onInputCapacity;
  const transportId = ++state.nextEpoch;
  const handle = {
    provider, active: true, intercepted: false, id: transportId, epoch: transportId,
    rawUpdate: provider.boundDocumentUpdateHandler,
    hasCapacity: () => hasCapacity(state),
    acceptancePrefix: () => state.nextInput,
    acknowledgeAcceptance(sequence) {
      if (handle.active && state.current === handle && state.ownerIsCurrent(state.owner)) pruneRawPrefix(state, sequence);
    },
    receive(message) {
      if (message?.type !== 'changes-command-result') return null;
      if (!handle.active || state.current !== handle || !state.ownerIsCurrent(state.owner)
        || message.room_generation !== state.generation) return { handled: true };
      const entry = state.pending.get(message.command_id);
      if (!entry || message.request_id !== entry.frame.request_id || !['ok', 'error'].includes(message.status)) return { handled: true };
      if (message.status === 'ok') {
        state.pending.delete(message.command_id);
        state.inputs.delete(entry.sequence);
        state.bytes -= entry.bytes;
        pruneRawPrefix(state, entry.sequence);
        for (const waiter of [...state.waiters]) {
          waiter.ids.delete(message.command_id);
          if (waiter.ids.size === 0) settle(state, waiter, ok());
        }
      } else {
        entry.errorCode = typeof message.errorCode === 'string' && /^[A-Z0-9_]{1,128}$/.test(message.errorCode)
          ? message.errorCode : 'COMMAND_REJECTED';
        for (const waiter of [...state.waiters]) {
          if (waiter.ids.has(message.command_id)) settle(state, waiter, { status: 'error', errorCode: entry.errorCode });
        }
      }
      return { handled: true, errorCode: message.status === 'error' ? entry.errorCode : null };
    },
    beforeAcceptance(timeoutMs) {
      if (!handle.active || state.current !== handle || !state.ownerIsCurrent(state.owner)) return Promise.resolve(null);
      if (state.pending.size === 0) { sendInputs(state, handle); return null; }
      for (const entry of state.pending.values()) {
        if (entry.errorCode) return Promise.resolve({ status: 'error', errorCode: entry.errorCode });
        // The ordered drain below includes every required raw predecessor.
      }
      sendInputs(state, handle);
      if (state.pending.size === 0) return null;
      const { promise, resolve } = Promise.withResolvers();
      const waiter = { ids: new Set(state.pending.keys()), resolve, transport: handle.id, timeout: null };
      waiter.timeout = setTimeout(() => settle(state, waiter, { status: 'error', errorCode: 'COMMAND_PROCESS_TIMEOUT' }), timeoutMs);
      state.waiters.add(waiter);
      return promise;
    },
    dispose() {
      if (!handle.active) return;
      handle.active = false;
      for (const waiter of [...state.waiters]) {
        if (waiter.transport === handle.id) settle(state, waiter, null);
      }
      if (state.current === handle) state.current = null;
      if (handle.intercepted) {
        if (provider.startSync === handle.startSync) {
          if (handle.hadOwnStartSync) provider.startSync = handle.originalStartSync;
          else delete provider.startSync;
        }
        document.on('update', handle.rawUpdate);
      }
    },
  };
  state.current = handle;
  state.available = hasCapacity(state);
  state.onInputCapacity?.(state.available);
  if (state.armed || state.pending.size > 0) arm(state, handle);
  return handle;
}
