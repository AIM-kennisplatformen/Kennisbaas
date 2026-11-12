import { toBase64 } from 'lib0/buffer';
import { uuidv4 } from 'lib0/random';
import { isSameCollaborationAccount } from './collaborationSession.js';
import { getTransactionRecordIds } from '../yjs/graphRecords.js';
import { dropStackItem, isolateStep, mergeIntoPreviousStep, releaseStackItem } from '../yjs/undoHistory.js';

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

// Command identity of a local transaction: the kind and targets it will leave as
// and whether the graph `UndoManager` may record it. Keyed by transaction so it
// needs no transport state and disappears with the transaction.
const commandTransactions = new WeakMap();
const undoHistories = new WeakMap();
const STEP = 'graph-command';
const INVERSE_KIND = Object.freeze({ create: 'delete', delete: 'create' });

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
    document, pending: new Map(), inputs: new Map(), nextInput: 0,
    waiters: new Set(), bytes: 0, available: true, onInputCapacity: null,
    owner: null, generation: null, ownerIsCurrent: () => false, current: null, armed: false, nextEpoch: 0,
    labelInputs: new Set(), inputEpoch: 0, onDurableInput: null,
  };
  state.update = (update, origin, _document, transaction) => {
    if (!transaction.local) {
      if (state.armed && state.current?.active && state.ownerIsCurrent(state.owner)) state.current.rawUpdate(update, origin);
      return;
    }
    let metadata = commandTransactions.get(transaction);
    commandTransactions.delete(transaction);
    // An undo or redo is an ordinary command; what it was is only known now.
    if (metadata?.history && !resolveHistoryCommand(document, metadata, transaction)) metadata = undefined;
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
  endCommand(document);
  if (state) {
    state.labelInputs.delete(handle);
    enqueueFrame(state, lifecycleFrame(state, input, 'commit'), input.contributed);
  }
  return true;
}

/**
 * `mayMutate(apply)` is the caller's permission guard: it calls `apply` only
 * while mutation is permitted. A cancellation that is not permitted leaves the
 * document and the history alone and closes the input with a metadata-only
 * cancellation, like a setter the guard refused.
 */
export function cancelGraphLabelInput(document, handle, restore, mayMutate = (apply) => apply()) {
  const input = labelInputContext(document, handle);
  if (!input) return false;
  if (input.closed) return true;
  if (typeof restore !== 'function' || input.cancelling) return false;
  const state = input.state;
  if (state && !hasCapacity(state)) return false;
  const operation = { transaction: null, update: null, accepted: false };
  input.cancelling = operation;
  const history = undoHistories.get(document);
  const steps = history ? sessionSteps(history, input) : [];
  // With a graph history, Escape on an input that made exactly one step is the
  // undo of that step: Yjs tracks the restoration and keeps earlier steps of
  // the field undoable. The setter serves the other inputs, and runs when an
  // outer transaction forbids an un-nested undo; steps it replaces are dropped.
  const single = steps.length === 1 && !document._transaction ? steps[0] : null;
  let failure;
  let failed = false;
  try {
    if (single) mayMutate(() => { operation.accepted = undoSessionStep(history, single, operation); });
    else {
      operation.accepted = restore() === true;
      if (operation.accepted) dropSessionSteps(history, steps);
    }
  } catch (error) {
    failure = error;
    failed = true;
  } finally {
    input.cancelling = null;
  }
  input.closed = true;
  endCommand(document);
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

/**
 * A command is a step boundary. Yjs's capture timer would otherwise merge two
 * quick commands, so the next write must start a new step. Inside an outer
 * transaction the boundary waits for that transaction: the `UndoManager`
 * records it only when it ends.
 */
function endCommand(document) {
  const history = undoHistories.get(document);
  if (!history) return;
  const stop = () => history.undoManager.stopCapturing();
  if (document._transaction) document.once('afterAllTransactions', stop);
  else stop();
}

/** The newest undo step, when the keystrokes of this label input made it. */
function sessionStep(history, input) {
  const step = history.undoManager.undoStack.at(-1);
  return step?.meta.get(STEP)?.labelInput === input ? step : null;
}

/** Every undo step the keystrokes of this label input made; an unrelated command splits a session into several. */
function sessionSteps(history, input) {
  return history.undoManager.undoStack.filter((step) => step.meta.get(STEP)?.labelInput === input);
}

/**
 * Escape on a label input that made one step: undo exactly that step,
 * un-nested, and discard both it and the redo it leaves. Yjs skips what someone
 * else changed since, and carries on to other steps when this one changes
 * nothing, so it is handed this step alone; steps around it keep their order.
 * The manager emits `stack-item-dropped` once its stacks are whole again.
 */
function undoSessionStep(history, step, operation) {
  const { undoManager } = history;
  history.cancelling = operation;
  let undone;
  try {
    undone = isolateStep(undoManager.undoStack, step, () => undoManager.undo());
  } finally {
    history.cancelling = null;
  }
  const redo = undone === null ? null : undoManager.redoStack.pop();
  releaseStackItem(undoManager, step);
  if (redo) releaseStackItem(undoManager, redo);
  undoManager.emit('stack-item-dropped', [{ stackItem: redo ?? step, type: redo ? 'redo' : 'undo' }, undoManager]);
  return undone !== null;
}

/** Forget steps that a setter restore replaced; their changes are no longer undoable on their own. */
function dropSessionSteps(history, steps) {
  if (!history) return;
  for (const step of steps) dropStackItem(history.undoManager, 'undo', step);
}

/**
 * Kind and targets of an undo or redo transaction. The step remembers its
 * original kind: undoing a create deletes, undoing a delete creates, redo repeats
 * the original. The targets are the records the transaction actually changed
 * (Yjs skips fields someone else changed later), which is also exactly what the
 * server captures; only an effect-free update falls back to the step's targets.
 */
function resolveHistoryCommand(document, metadata, transaction) {
  const { undoManager } = metadata.history;
  const step = undoManager.currStackItem?.meta.get(STEP);
  if (!step) return false;
  metadata.kind = undoManager.undoing ? INVERSE_KIND[step.kind] ?? step.kind : step.kind;
  const ids = new Set([
    ...getTransactionRecordIds(transaction, document.getMap('entities')),
    ...getTransactionRecordIds(transaction, document.getMap('edges')),
  ]);
  metadata.targets = ids.size > 0 ? ids : new Set(step.targets);
  return true;
}

/**
 * Whether the document may issue a command now: not retired, and, once a
 * transport is attached, its owner is current and its pending queue has room.
 * `runGraphCommand` refuses on exactly this; an undo or redo cannot be refused
 * from `beforeTransaction`, so its caller asks first.
 */
export function canRunGraphCommand(document) {
  if (!document || retiredDocuments.has(document)) return false;
  const state = documents.get(document);
  return !state || (state.ownerIsCurrent(state.owner) && hasCapacity(state));
}

/** The command (`kind`, `targets`, `labelInput`) a recorded undo step remembers; undefined for a step of another source. */
export function getGraphStep(stackItem) {
  return stackItem.meta.get(STEP);
}

/** Execute the existing guarded mutation without replacing an outer binding origin. */
export function runGraphCommand(document, descriptor, mutation) {
  if (!canRunGraphCommand(document)) return false;
  const scoped = descriptor != null && Object.hasOwn(descriptor, 'labelInput');
  if (scoped && (descriptor.kind !== 'set-field' || descriptor.targets.length !== 1
    || !isGraphLabelInputCurrent(document, descriptor.labelInput, descriptor.objectKind, descriptor.targets[0], descriptor.property))) return false;
  const input = scoped ? labelInputs.get(descriptor.labelInput) : null;
  const state = documents.get(document);
  if (state) arm(state, state.current);
  let accepted = false;
  const execute = () => document.transact((transaction) => {
    const previous = commandTransactions.get(transaction);
    if (state && previous && previous.labelInputId !== input?.id) return;
    const cancellation = input?.cancelling;
    if (state && cancellation) {
      if (cancellation.transaction && cancellation.transaction !== transaction) return;
      cancellation.transaction = transaction;
    }
    accepted = mutation() !== false;
    if (!accepted || descriptor.isEffective?.() === false) return;
    if (input) input.contributed = true;
    let metadata = commandTransactions.get(transaction);
    if (!metadata) {
      metadata = { kind: descriptor.kind, targets: new Set(), owner: state?.owner, undoable: true,
        ...(input ? { labelInputId: input.id, labelInput: input } : {}) };
      commandTransactions.set(transaction, metadata);
    }
    // An Escape restore is never a step of its own; neither is a command that says so.
    if (descriptor.undoable === false || cancellation) metadata.undoable = false;
    if (cancellation) metadata.cancellation = cancellation;
    // Nested graph helpers within one existing transaction share its command.
    for (const id of descriptor.targets) metadata.targets.add(String(id));
  });
  // A command that belongs to the open label input (same handle) continues its
  // step, and Yjs splits a step whose next write comes 500 ms or more later, so
  // the window is widened for it. Every other command is its own step: it
  // neither joins the step before it nor lets the next write join it.
  const history = undoHistories.get(document);
  const continuesStep = Boolean(history && input && sessionStep(history, input));
  if (history && !continuesStep) history.undoManager.stopCapturing();
  if (continuesStep) mergeIntoPreviousStep(history.undoManager, execute);
  else execute();
  if (!(input && !input.closed)) endCommand(document);
  return accepted;
}

/** `captureTransaction` of the graph `UndoManager`: only commands, and its own undo and redo, are steps. */
export function isUndoableTransaction(transaction) {
  return commandTransactions.get(transaction)?.undoable === true;
}

/**
 * Make the graph `UndoManager` (over `entities` and `edges`, `captureTransaction:
 * isUndoableTransaction`) work with the command layer. Every command ends a step,
 * the step remembers its command, and the manager's own undo and redo
 * transactions leave as ordinary attributed commands with the inverse kind.
 *
 * Call `undoManager.undo()` and `redo()` un-nested. Inside another `transact`
 * Yjs commits the undo under that outer origin, records it as a new edit and
 * breaks redo; that is refused with an error.
 *
 * `stack-item-dropped` (`{ stackItem, type }`, `type` the stack it left) is
 * emitted on the manager whenever a step leaves the history without an undo or
 * redo of it: an Escape-cancelled label input discards its step (and the redo of
 * it), a setter restore drops the steps of its session, and a graph undo or redo
 * that is blocked or refused drops its step (`dropStackItem`). Returns the detach
 * function.
 */
export function attachGraphUndoManager(document, undoManager) {
  if (undoHistories.has(document)) throw new Error('A graph undo manager is already attached to this document');
  const history = { undoManager, transaction: null, cancelling: null };
  const beforeTransaction = (transaction) => {
    if (transaction.origin !== undoManager) return;
    const state = documents.get(document);
    if (state) arm(state, state.current);
    // A label input cancelled through its own undo leaves as that input's cancellation.
    const cancellation = history.cancelling;
    if (cancellation) cancellation.transaction = transaction;
    commandTransactions.set(transaction, {
      history, undoable: true, kind: null, targets: new Set(), owner: state?.owner,
      ...(cancellation ? { cancellation } : {}),
    });
  };
  // The transaction whose stack item is being added; the event does not carry it.
  const beforeObserverCalls = (transaction) => { history.transaction = transaction; };
  const afterTransactionCleanup = () => { history.transaction = null; };
  const stackItemAdded = ({ stackItem }) => {
    const popped = undoManager.currStackItem?.meta.get(STEP);
    const metadata = commandTransactions.get(history.transaction);
    const step = popped ?? (metadata && !metadata.history ? Object.freeze({
      kind: metadata.kind, targets: Object.freeze([...metadata.targets]), labelInput: metadata.labelInput,
    }) : null);
    if (step) stackItem.meta.set(STEP, step);
  };
  // Refuse before anything changes: nested, Yjs would commit the undo under the outer origin.
  const guards = ['undo', 'redo'].map((name) => {
    const hadOwn = Object.hasOwn(undoManager, name);
    const original = undoManager[name];
    undoManager[name] = function guarded(...args) {
      if (document._transaction) throw new Error(`Graph ${name} must not run inside another transaction`);
      return original.apply(this, args);
    };
    return () => { if (hadOwn) undoManager[name] = original; else delete undoManager[name]; };
  });
  document.on('beforeTransaction', beforeTransaction);
  document.on('beforeObserverCalls', beforeObserverCalls);
  document.on('afterTransactionCleanup', afterTransactionCleanup);
  undoManager.on('stack-item-added', stackItemAdded);
  undoHistories.set(document, history);
  return () => {
    for (const release of guards) release();
    document.off('beforeTransaction', beforeTransaction);
    document.off('beforeObserverCalls', beforeObserverCalls);
    document.off('afterTransactionCleanup', afterTransactionCleanup);
    undoManager.off('stack-item-added', stackItemAdded);
    if (undoHistories.get(document) === history) undoHistories.delete(document);
  };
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
