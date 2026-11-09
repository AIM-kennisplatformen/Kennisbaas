import { randomUUID } from 'node:crypto';

const MAX_PENDING_ACTIONS = 10_000;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const AVATAR_COLORS = new Set([
  '#14B8A6', '#FF6B6B', '#8B5CF6', '#F59E0B', '#6366F1', '#10B981', '#F43F5E', '#0EA5E9',
  '#F97316', '#D946EF', '#84CC16', '#06B6D4', '#EF4444', '#A855F7', '#22C55E', '#3B82F6',
]);

function captureError(code) {
  return Object.assign(new Error(code), { code, reason: code });
}

function verifiedIdentity(document, context) {
  const auth = context?.auth;
  if (typeof auth?.user_id !== 'string' || !auth.user_id
    || typeof auth?.kb_id !== 'string' || auth.kb_id !== document.__journalCheckpoint?.kb_id
    || typeof auth?.username !== 'string' || !auth.username.trim()) {
    throw captureError('AUTHENTICATION_FAILED');
  }
  return auth;
}

function verifiedActor(document, context, connection) {
  const auth = verifiedIdentity(document, context);
  let color = '#14B8A6';
  // Awareness supplies appearance only. Its name/client ID never supplies identity.
  for (const clientId of document.getClients?.(connection) ?? []) {
    const candidate = document.awareness?.getStates().get(clientId)?.user?.color;
    const normalized = typeof candidate === 'string' ? candidate.toUpperCase() : '';
    if (AVATAR_COLORS.has(normalized)) { color = normalized; break; }
  }
  return {
    user_id: auth.user_id,
    name: auth.username,
    avatar: { initials: auth.username.trim().replace(/\s+/g, '').slice(0, 2).toWellFormed() || '?', color },
  };
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function actionGroups(changes) {
  // A real wiki contribution keeps its existing mixed graph/wiki action boundary.
  if (changes.some((change) => change.object_kind === 'wiki')) return [{ kind: 'wiki-edit', changes }];
  const groups = new Map();
  const append = (kind, change) => {
    let values = groups.get(kind);
    if (!values) { values = []; groups.set(kind, values); }
    values.push(change);
  };
  for (const change of changes) {
    if (change.property === 'position') append('move', change);
    else if (change.property === 'record') {
      if (change.before === null) append('create', change);
      else if (change.after === null) append('delete', change);
      else {
        // A record replacement has both lifecycle effects, not a graph-field value.
        append('delete', { ...change, after: null });
        append('create', { ...change, before: null });
      }
    } else append('set-field', change);
  }
  return [...groups].map(([kind, values]) => ({ kind, changes: values }));
}

function commandTargets(command, groups, changes) {
  if (command) {
    const original = new Set(command.target_ids);
    const compatible = groups.every((group) => group.changes.every((change) => original.has(change.object_id)
      || (group.kind === 'delete' && change.object_kind === 'arrow' && change.property === 'record'
        && change.before !== null && change.after === null
        && (original.has(change.before.source_concept_uuid) || original.has(change.before.target_concept_uuid)))));
    if (compatible) return command.target_ids;
  }
  return [...new Set(changes.map((change) => change.object_id))].sort();
}

export function createGraphActionCapture(document) {
  const captureId = randomUUID();
  const transactions = new WeakMap();
  const commands = new WeakMap();
  const pending = new Map();
  let ordinal = 0;
  let pendingBytes = 0;
  return {
    assertWritable(context) {
      verifiedIdentity(document, context);
      // Stop subsequent updates before Yjs applies them. An applied oversized
      // transaction remains pending rather than losing its attributed input;
      // journal byte-capacity failures never clear that pending input.
      if (pending.size >= MAX_PENDING_ACTIONS || pendingBytes >= MAX_PENDING_BYTES) {
        throw captureError('CAPACITY_EXCEEDED');
      }
    },
    applyCommand(connection, descriptor, applyUpdate) {
      const origin = { source: 'connection', connection };
      document.transact((transaction) => {
        commands.set(transaction, descriptor);
        applyUpdate(origin);
      }, origin);
    },
    begin(transaction) {
      const origin = transaction.origin;
      if (origin?.source !== 'connection') return null;
      const connection = origin.connection;
      const actor = verifiedActor(document, connection?.context, connection);
      return (change) => {
        let captured = transactions.get(transaction);
        if (!captured) {
          captured = { actor, occurred_at: new Date().toISOString(), changes: [] };
          transactions.set(transaction, captured);
        }
        captured.changes.push(structuredClone(change));
      };
    },
    finish(transaction) {
      const command = commands.get(transaction);
      commands.delete(transaction);
      const captured = transactions.get(transaction);
      if (!captured) return;
      transactions.delete(transaction);
      const groups = actionGroups(captured.changes);
      const targets = commandTargets(command, groups, captured.changes);
      const commandId = command?.command_id ?? randomUUID();
      for (const group of groups) {
        const action = freeze({
          action_id: randomUUID(), capture_id: captureId, action_ordinal: ++ordinal,
          command_id: commandId, command_kind: group.kind, target_ids: targets,
          actor: captured.actor, occurred_at: captured.occurred_at, changes: group.changes,
        });
        const bytes = Buffer.byteLength(JSON.stringify(action));
        pending.set(action.action_ordinal, { action, bytes });
        pendingBytes += bytes;
      }
    },
    capture() {
      return Object.freeze([...pending.values()].map(({ action }) => action));
    },
    acknowledge(actions) {
      for (const action of actions) {
        const current = pending.get(action.action_ordinal);
        if (current?.action !== action) continue;
        pending.delete(action.action_ordinal);
        pendingBytes -= current.bytes;
      }
    },
  };
}
