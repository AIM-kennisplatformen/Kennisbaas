import { toBase64 } from 'lib0/buffer';
import { uuidv4 } from 'lib0/random';
import { isSameCollaborationAccount } from './collaborationSession.js';

const documents = new WeakMap();
const retiredDocuments = new WeakSet();
const labelInputs = new WeakMap();
const MAX_PENDING_INPUTS = 10_000;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const EMPTY_UPDATE = new Uint8Array(2);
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
function enqueueFrame(state, frame, durable = false) {
  Object.freeze(frame);
  const json = JSON.stringify(frame);
  const bytes = encoder.encode(json).byteLength;
  const entry = { kind: frame.type === 'changes-command' ? 'command' : 'label-input',
    sequence: ++state.nextInput, frame, json, bytes, sentEpoch: null, errorCode: null };
  state.pending.set(frame.request_id, entry);
  state.inputs.set(entry.sequence, entry);
  state.bytes += bytes;
  // Preserve the one already-applied command if it crosses the budget.
  if (bytes > MAX_PENDING_BYTES) entry.errorCode = 'COMMAND_CAPACITY_EXCEEDED';
  notifyCapacity(state);
  if (durable) state.onDurableInput?.();
  if (state.current) sendInputs(state, state.current);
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
    labelInputs: new Set(), inputEpoch: 0, onDurableInput: null,
  };
  state.update = (update, origin, _document, transaction) => {
    if (!transaction.local) {
      if (state.armed && state.current?.active && state.ownerIsCurrent(state.owner)) state.current.rawUpdate(update, origin);
      return;
    }
    const metadata = state.metadata.get(transaction);
    state.metadata.delete(transaction);
    if (metadata?.cancellation) {
      if (sameOwner(metadata.owner, state.owner)) metadata.cancellation.update = update;
      return;
    }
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
    const frame = {
      type: 'changes-command', request_id: uuidv4(), room_generation: state.generation,
      command_id: uuidv4(), command_kind: metadata.kind,
      target_ids: Object.freeze([...metadata.targets].sort()), update: toBase64(update),
      ...(metadata.labelInputId === undefined ? {} : { label_input_id: metadata.labelInputId }),
    };
    enqueueFrame(state, frame);
  };
  state.destroy = () => {
    state.current?.dispose();
    for (const waiter of [...state.waiters]) settle(state, waiter, null);
    state.pending.clear();
    state.inputs.clear();
    state.onInputCapacity = null;
    state.labelInputs.clear();
    state.onDurableInput = null;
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

function labelInputContext(document, handle) {
  const input = labelInputs.get(handle);
  if (!input || input.document !== document || document.isDestroyed || retiredDocuments.has(document)) return null;
  const state = documents.get(document);
  if (input.state !== state) return null;
  if (state && (input.epoch !== state.inputEpoch || !state.ownerIsCurrent(state.owner)
    || !isSameCollaborationAccount(input.owner, state.owner)
    || input.owner.knowledgebase !== state.owner?.knowledgebase || input.owner.localOnly !== state.owner?.localOnly
    || input.generation !== state.generation)) return null;
  return input;
}

export function isGraphLabelInputCurrent(document, handle, objectKind, objectId, property) {
  const input = labelInputContext(document, handle);
  return Boolean(input && !input.closed && input.objectKind === objectKind && input.objectId === String(objectId)
    && input.property === property && document.getMap(input.root).get(input.objectId) === input.record
    && typeof input.record.get(property) === 'string');
}

function lifecycleFrame(state, input, operation) {
  return {
    type: 'changes-label-input', operation, request_id: uuidv4(), room_generation: state.generation,
    label_input_id: input.id, object_kind: input.objectKind, object_id: input.objectId, property: input.property,
  };
}

export function startGraphLabelInput(document, { objectKind, objectId, property }) {
  if (!document || document.isDestroyed || retiredDocuments.has(document)) return null;
  if (!((objectKind === 'concept' && property === 'label')
    || (objectKind === 'arrow' && ['label_forward', 'label_backward'].includes(property)))) return null;
  const root = objectKind === 'concept' ? 'entities' : 'edges';
  const record = document.getMap(root).get(String(objectId));
  if (!record || typeof record.get?.(property) !== 'string') return null;
  const state = documents.get(document);
  if (state && (!state.ownerIsCurrent(state.owner) || !hasCapacity(state)
    || state.labelInputs.size >= MAX_PENDING_INPUTS)) return null;
  const handle = Object.freeze({});
  const input = {
    document, state, root, record, objectKind, objectId: String(objectId), property,
    id: state ? uuidv4() : null, owner: state?.owner, generation: state?.generation,
    epoch: state?.inputEpoch, closed: false, contributed: false,
  };
  labelInputs.set(handle, input);
  if (state) {
    arm(state, state.current);
    state.labelInputs.add(handle);
    enqueueFrame(state, lifecycleFrame(state, input, 'start'));
  }
  return handle;
}

export function commitGraphLabelInput(document, handle) {
  const input = labelInputContext(document, handle);
  if (!input) return false;
  if (input.closed) return true;
  const state = input.state;
  if (state && !hasCapacity(state)) return false;
  input.closed = true;
  if (state) {
    state.labelInputs.delete(handle);
    enqueueFrame(state, lifecycleFrame(state, input, 'commit'), input.contributed);
  }
  return true;
}

export function cancelGraphLabelInput(document, handle, restore) {
  const input = labelInputContext(document, handle);
  if (!input) return false;
  if (input.closed) return true;
  if (typeof restore !== 'function' || input.cancelling) return false;
  const state = input.state;
  if (state && !hasCapacity(state)) return false;
  const operation = { transaction: null, update: null, accepted: false };
  input.cancelling = operation;
  let failure;
  let failed = false;
  try {
    operation.accepted = restore() === true;
  } catch (error) {
    failure = error;
    failed = true;
  } finally {
    input.cancelling = null;
  }
  input.closed = true;
  if (state) {
    state.labelInputs.delete(handle);
    const finish = () => {
      document.off('afterAllTransactions', finish);
      if (labelInputContext(document, handle) !== input) return;
      const frame = lifecycleFrame(state, input, 'cancel');
      if (operation.update !== null || operation.accepted) {
        frame.command_id = uuidv4();
        frame.update = toBase64(operation.update ?? EMPTY_UPDATE);
      }
      enqueueFrame(state, frame, input.contributed);
    };
    // Existing outer transactions own their origin and emit their actual update
    // before this completion. A no-effect/refused setter emits no Yjs update.
    if (document._transaction) document.on('afterAllTransactions', finish);
    else finish();
  }
  if (failed) throw failure;
  return true;
}


/** Execute the existing guarded mutation without replacing an outer binding origin. */
export function runGraphCommand(document, descriptor, mutation) {
  if (!document || retiredDocuments.has(document)) return false;
  const scoped = descriptor != null && Object.hasOwn(descriptor, 'labelInput');
  if (scoped && (descriptor.kind !== 'set-field' || descriptor.targets.length !== 1
    || !isGraphLabelInputCurrent(document, descriptor.labelInput, descriptor.objectKind, descriptor.targets[0], descriptor.property))) return false;
  const input = scoped ? labelInputs.get(descriptor.labelInput) : null;
  const state = documents.get(document);
  if (!state) {
    const accepted = mutation() !== false;
    if (input && accepted && descriptor.isEffective?.() !== false) input.contributed = true;
    return accepted;
  }
  if (!state.ownerIsCurrent(state.owner) || !hasCapacity(state)) return false;
  arm(state, state.current);
  let accepted = false;
  document.transact((transaction) => {
    const previous = state.metadata.get(transaction);
    if (previous && previous.labelInputId !== input?.id) return;
    const cancellation = input?.cancelling;
    if (cancellation) {
      if (cancellation.transaction && cancellation.transaction !== transaction) return;
      cancellation.transaction = transaction;
    }
    accepted = mutation() !== false;
    if (!accepted || descriptor.isEffective?.() === false) return;
    if (input) input.contributed = true;
    let metadata = state.metadata.get(transaction);
    if (!metadata) {
      metadata = { kind: descriptor.kind, targets: new Set(), owner: state.owner,
        ...(input ? { labelInputId: input.id } : {}) };
      state.metadata.set(transaction, metadata);
    }
    if (cancellation) metadata.cancellation = cancellation;
    // Nested graph helpers within one existing transaction share its command.
    for (const id of descriptor.targets) metadata.targets.add(String(id));
  });
  return accepted;
}

/** Queued bytes belong to account + KB/mode + generation, not credential lifetime. */
export function attachGraphCommandTransport({ document, provider, owner, generation, ownerIsCurrent, onInputCapacity = null, onDurableInput = null }) {
  const state = documents.get(document) ?? createState(document);
  state.current?.dispose();
  if (!isSameCollaborationAccount(state.owner, owner)
    || state.owner.knowledgebase !== owner.knowledgebase || state.owner.localOnly !== owner.localOnly
    || state.generation !== generation) {
    for (const waiter of [...state.waiters]) settle(state, waiter, null);
    state.pending.clear();
    state.inputs.clear();
    state.labelInputs.clear();
    state.inputEpoch += 1;
    state.nextInput = 0;
    state.bytes = 0;
  }
  state.owner = { ...owner };
  state.generation = generation;
  state.ownerIsCurrent = ownerIsCurrent;
  state.onInputCapacity = onInputCapacity;
  state.onDurableInput = onDurableInput;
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
      if (!['changes-command-result', 'changes-label-input-result'].includes(message?.type)) return null;
      if (!handle.active || state.current !== handle || !state.ownerIsCurrent(state.owner)
        || message.room_generation !== state.generation) return { handled: true };
      const entry = state.pending.get(message.request_id);
      if (!entry || !['ok', 'error'].includes(message.status)
        || (entry.kind === 'command'
          ? message.type !== 'changes-command-result' || message.command_id !== entry.frame.command_id
          : message.type !== 'changes-label-input-result' || message.label_input_id !== entry.frame.label_input_id)) return { handled: true };
      if (message.status === 'ok') {
        state.pending.delete(message.request_id);
        state.inputs.delete(entry.sequence);
        state.bytes -= entry.bytes;
        pruneRawPrefix(state, entry.sequence);
        for (const waiter of [...state.waiters]) {
          waiter.ids.delete(message.request_id);
          if (waiter.ids.size === 0) settle(state, waiter, ok());
        }
      } else {
        entry.errorCode = typeof message.errorCode === 'string' && /^[A-Z0-9_]{1,128}$/.test(message.errorCode)
          ? message.errorCode : 'COMMAND_REJECTED';
        for (const waiter of [...state.waiters]) {
          if (waiter.ids.has(message.request_id)) settle(state, waiter, { status: 'error', errorCode: entry.errorCode });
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
