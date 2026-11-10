import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';

const MAX_PENDING_ACTIONS = 10_000;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
const LABEL_INPUT_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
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

function commandPositions(document, command) {
  if (!['move', 'layout'].includes(command.command_kind)) return null;
  const entities = document.getMap('entities');
  const positions = new Map();
  for (const id of command.target_ids) {
    const record = entities.get(id);
    const position = record?.get?.('position');
    if (!(record instanceof Y.Map) || !Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return null;
    positions.set(id, {
      object_id: id, object_kind: 'concept', label: String(record.get('label') ?? ''), property: 'position',
      before: { x: position.x, y: position.y }, after: { x: position.x, y: position.y },
    });
  }
  return positions;
}

function fieldKey(kind, id, property) {
  return `${kind}:${id}:${property}`;
}

function assertScopedLabelUpdate(document, scope, decoded) {
  if (!Array.isArray(decoded?.structs) || !(decoded?.ds?.clients instanceof Map)) throw captureError('INVALID_REQUEST');
  const retired = scope.record._item?.deleted === true;
  const created = new Map();
  const coverage = new Map();
  for (const item of decoded.structs) {
    if (item.id.clock + item.length <= Y.getState(document.store, item.id.client)) continue;
    let items = created.get(item.id.client);
    if (!items) { items = []; created.set(item.id.client, items); }
    const previous = items.at(-1);
    if (previous && previous.id.clock + previous.length > item.id.clock) throw captureError('INVALID_REQUEST');
    items.push(item);
    coverage.set(item, false);
  }
  const find = (id) => {
    if (!id) return null;
    if (id.clock < Y.getState(document.store, id.client)) return Y.getItem(document.store, id);
    const items = created.get(id.client);
    if (!items || id.clock < items[0].id.clock || id.clock >= items.at(-1).id.clock + items.at(-1).length) return null;
    const item = items[Y.findIndexSS(items, id.clock)];
    return item.id.clock <= id.clock && id.clock < item.id.clock + item.length ? item : null;
  };
  const inertRoutes = retired ? new Map() : null;
  const isInert = (item) => {
    if (item instanceof Y.GC) return true;
    if (!(item instanceof Y.Item)) return false;
    if (inertRoutes.has(item)) return inertRoutes.get(item);
    inertRoutes.set(item, false);
    const left = find(item.origin);
    const right = find(item.rightOrigin);
    let result = left instanceof Y.GC || right instanceof Y.GC;
    if (!result) {
      if (item.parent instanceof Y.ID) {
        const parent = find(item.parent);
        result = parent instanceof Y.GC || (parent instanceof Y.Item
          && (parent.deleted || !(parent.content instanceof Y.ContentType)));
      } else if (item.parent === null) {
        result = isInert(left ?? right);
      } else {
        result = item.parent instanceof Y.AbstractType && item.parent._item?.deleted === true;
      }
    }
    inertRoutes.set(item, result);
    return result;
  };
  const routes = new Map();
  const belongs = (item) => {
    if (!(item instanceof Y.Item)) return false;
    if (routes.has(item)) return routes.get(item);
    routes.set(item, false);
    let matches = false;
    if (item.parent === scope.record) matches = item.parentSub === scope.identity.property;
    else if (item.parent instanceof Y.ID) {
      const parent = scope.record._item.id;
      matches = item.parent.client === parent.client && item.parent.clock === parent.clock
        && item.parentSub === scope.identity.property;
    } else if (item.parent === null) matches = belongs(find(item.origin ?? item.rightOrigin));
    routes.set(item, matches);
    return matches;
  };
  // GC anchors and deleted parents cannot change live records. Their inert
  // structs must still integrate so later commands do not lose causal clocks.
  const matches = retired ? isInert : belongs;
  // Inspect only the supplied structs/delete ranges, never a graph snapshot.
  const strings = [];
  const intermediates = [];
  for (const items of created.values()) {
    for (const item of items) {
      if (item instanceof Y.GC) continue;
      if (!(item instanceof Y.Item) || !matches(item)) throw captureError('INVALID_REQUEST');
      if (item.content instanceof Y.ContentDeleted || Y.isDeleted(decoded.ds, item.id)) intermediates.push(item);
      else {
        if (!(item.content instanceof Y.ContentAny) || item.length !== 1
          || typeof item.content.getContent()[0] !== 'string') throw captureError('INVALID_REQUEST');
        strings.push(item);
      }
    }
  }
  const current = scope.record._map.get(scope.identity.property);
  let replacesCurrent = false;
  for (const string of strings) {
    let item = string;
    while (coverage.has(item) && !coverage.get(item)) {
      coverage.set(item, true);
      if (current && item.id.client === current.id.client && item.id.clock <= current.id.clock
        && current.id.clock + current.length <= item.id.clock + item.length) replacesCurrent = true;
      item = find(item.origin);
    }
    if (item === current) replacesCurrent = true;
  }
  // Deleted intermediates need a surviving string descendant. Map deletions do
  // not fall back to older values, so removing the current item needs one too.
  if (intermediates.some((item) => !coverage.get(item))
    || (!retired && (!current || current.deleted || Y.isDeleted(decoded.ds, current.id)) && !replacesCurrent)) {
    throw captureError('INVALID_REQUEST');
  }
  for (const [client, ranges] of decoded.ds.clients) {
    let previousEnd = 0;
    for (const range of ranges) {
      const end = range.clock + range.len;
      if (range.clock < previousEnd) throw captureError('INVALID_REQUEST');
      previousEnd = end;
      let clock = range.clock;
      while (clock < end) {
        const item = find(Y.createID(client, clock));
        if (!item || (!(item instanceof Y.GC) && !item.deleted && !matches(item))) throw captureError('INVALID_REQUEST');
        const next = item.id.clock + item.length;
        if (next <= clock) throw captureError('INVALID_REQUEST');
        clock = next;
      }
    }
  }
}

function isIntegratedUpdate(document, decoded) {
  if (!Array.isArray(decoded?.structs) || !(decoded?.ds?.clients instanceof Map)) throw captureError('INVALID_REQUEST');
  if (decoded.structs.some((item) => item.id.clock + item.length > Y.getState(document.store, item.id.client))) return false;
  for (const [client, ranges] of decoded.ds.clients) {
    for (const range of ranges) {
      const end = range.clock + range.len;
      if (end > Y.getState(document.store, client)) return false;
      let clock = range.clock;
      while (clock < end) {
        const item = Y.getItem(document.store, Y.createID(client, clock));
        if (!(item instanceof Y.GC) && !item.deleted) return false;
        clock = item.id.clock + item.length;
      }
    }
  }
  return true;
}

export function createGraphActionCapture(document) {
  const captureId = randomUUID();
  const transactions = new WeakMap();
  const commands = new WeakMap();
  const pending = new Map();
  const labelInputs = new Map();
  const fieldInputs = new Map();
  let baselineBytes = 0;
  let ordinal = 0;
  let pendingBytes = 0;
  const append = (value) => {
    const input = freeze({ ...value, capture_id: captureId, capture_ordinal: ++ordinal });
    const bytes = Buffer.byteLength(JSON.stringify(input));
    pending.set(input.capture_ordinal, { input, bytes });
    pendingBytes += bytes;
    return input;
  };
  const assertWritable = (context) => {
    verifiedIdentity(document, context);
    // An already-applied oversized transaction stays pending; subsequent writes
    // stop rather than dropping its immutable prefix.
    if (pending.size >= MAX_PENDING_ACTIONS || pendingBytes >= MAX_PENDING_BYTES) throw captureError('CAPACITY_EXCEEDED');
  };
  const ownedInput = (connection, descriptor) => {
    const auth = verifiedIdentity(document, connection?.context);
    const scope = labelInputs.get(descriptor.label_input_id);
    if (!scope) throw captureError('INVALID_REQUEST');
    if (scope.actor.user_id !== auth.user_id || scope.kb_id !== auth.kb_id) throw captureError('AUTHENTICATION_FAILED');
    if (scope.identity.room_generation !== connection.context.roomGeneration
      || (descriptor.room_generation !== undefined && descriptor.room_generation !== scope.identity.room_generation)) {
      throw captureError('ROOM_GENERATION_CHANGED');
    }
    for (const field of ['object_kind', 'object_id', 'property']) {
      if (descriptor[field] !== undefined && descriptor[field] !== scope.identity[field]) throw captureError('INVALID_REQUEST');
    }
    return scope;
  };
  const closeInput = (scope) => {
    const identity = scope.identity;
    clearTimeout(scope.expiryTimer);
    labelInputs.delete(identity.label_input_id);
    baselineBytes -= scope.beforeBytes;
    const key = fieldKey(identity.object_kind, identity.object_id, identity.property);
    const ids = fieldInputs.get(key);
    ids.delete(identity.label_input_id);
    if (ids.size === 0) fieldInputs.delete(key);
  };
  const activeInput = (id, now = Date.now()) => {
    const scope = labelInputs.get(id);
    if (scope && scope.latestEditAt !== null && now >= scope.latestEditAt + LABEL_INPUT_RETENTION_MS) {
      closeInput(scope);
      return null;
    }
    return scope ?? null;
  };
  const scheduleExpiry = (scope) => {
    clearTimeout(scope.expiryTimer);
    const remaining = scope.latestEditAt + LABEL_INPUT_RETENTION_MS - Date.now();
    if (remaining <= 0) { closeInput(scope); return; }
    scope.expiryTimer = setTimeout(scope.onExpiry, Math.min(remaining, MAX_TIMER_DELAY_MS));
    scope.expiryTimer.unref?.();
  };
  document.on('destroy', () => {
    for (const scope of labelInputs.values()) closeInput(scope);
  });
  const observedLabel = (scope) => {
    const root = scope.identity.object_kind === 'concept' ? 'entities' : 'edges';
    const record = document.getMap(root).get(scope.identity.object_id);
    const value = record instanceof Y.Map ? record.get(scope.identity.property) : null;
    return { record, value: typeof value === 'string' ? value : null };
  };
  const finishMetadataCancellation = (connection, scope, result, value) => {
    if (scope.contributed) append({
      ...scope.identity, kind: 'label-input-cancel',
      actor: verifiedActor(document, connection.context, connection), occurred_at: new Date().toISOString(),
      restoration: { result, action_id: null, value },
    });
    closeInput(scope);
  };
  return {
    assertWritable,
    startLabelInput(connection, descriptor) {
      assertWritable(connection?.context);
      if (activeInput(descriptor.label_input_id)) { ownedInput(connection, descriptor); return; }
      const auth = verifiedIdentity(document, connection?.context);
      if (descriptor.room_generation !== connection.context.roomGeneration) throw captureError('ROOM_GENERATION_CHANGED');
      if (!((descriptor.object_kind === 'concept' && descriptor.property === 'label')
        || (descriptor.object_kind === 'arrow' && ['label_forward', 'label_backward'].includes(descriptor.property)))) {
        throw captureError('INVALID_REQUEST');
      }
      const root = descriptor.object_kind === 'concept' ? 'entities' : 'edges';
      const record = document.getMap(root).get(descriptor.object_id);
      if (!(record instanceof Y.Map) || typeof record.get(descriptor.property) !== 'string') throw captureError('INVALID_REQUEST');
      const before = record.get(descriptor.property);
      const beforeBytes = Buffer.byteLength(before);
      if (labelInputs.size >= MAX_PENDING_ACTIONS || baselineBytes + beforeBytes > MAX_PENDING_BYTES) throw captureError('CAPACITY_EXCEEDED');
      const identity = Object.freeze({
        label_input_id: descriptor.label_input_id, room_generation: descriptor.room_generation,
        object_kind: descriptor.object_kind, object_id: descriptor.object_id, property: descriptor.property,
      });
      const scope = {
        identity, record, before, beforeBytes, kb_id: auth.kb_id,
        actor: freeze(verifiedActor(document, connection.context, connection)),
        occurred_at: new Date().toISOString(), contributed: false, intervened: false,
        latestEditAt: null, expiryTimer: null, onExpiry: null,
      };
      scope.onExpiry = () => {
        scope.expiryTimer = null;
        if (activeInput(identity.label_input_id) === scope) scheduleExpiry(scope);
      };
      labelInputs.set(identity.label_input_id, scope);
      baselineBytes += beforeBytes;
      const key = fieldKey(identity.object_kind, identity.object_id, identity.property);
      let ids = fieldInputs.get(key);
      if (!ids) { ids = new Set(); fieldInputs.set(key, ids); }
      ids.add(identity.label_input_id);
    },
    commitLabelInput(connection, descriptor) {
      assertWritable(connection?.context);
      if (descriptor.room_generation !== connection.context.roomGeneration) throw captureError('ROOM_GENERATION_CHANGED');
      // A lost processed reply can replay a closure whose durable prefix was acknowledged.
      if (!activeInput(descriptor.label_input_id)) return;
      const scope = ownedInput(connection, descriptor);
      if (scope.contributed) append({
        ...scope.identity, kind: 'label-input-commit',
        actor: verifiedActor(document, connection.context, connection), occurred_at: new Date().toISOString(),
      });
      closeInput(scope);
    },
    applyCommand(connection, descriptor, applyUpdate, decoded) {
      if (descriptor.label_input_id !== undefined) {
        const current = activeInput(descriptor.label_input_id);
        if (current) {
          const scope = ownedInput(connection, descriptor);
          const root = scope.identity.object_kind === 'concept' ? 'entities' : 'edges';
          if (descriptor.command_kind !== 'set-field' || descriptor.target_ids.length !== 1
            || descriptor.target_ids[0] !== scope.identity.object_id
            || document.getMap(root).get(scope.identity.object_id) !== scope.record
            || typeof scope.record.get(scope.identity.property) !== 'string') throw captureError('INVALID_REQUEST');
          assertScopedLabelUpdate(document, scope, decoded);
        } else {
          descriptor = { command_id: descriptor.command_id, command_kind: descriptor.command_kind,
            target_ids: descriptor.target_ids };
        }
      }
      // Freeze the full valid selection before applying/coalescing its update.
      // Equal selected positions still supply the group's historical baseline.
      const positions = commandPositions(document, descriptor);
      const origin = { source: 'connection', connection };
      document.transact((transaction) => {
        commands.set(transaction, positions ? { ...descriptor, positions } : descriptor);
        applyUpdate(origin);
      }, origin);
    },
    cancelLabelInput(connection, descriptor, applyUpdate, decoded) {
      assertWritable(connection?.context);
      if (descriptor.room_generation !== connection.context.roomGeneration) throw captureError('ROOM_GENERATION_CHANGED');
      const attempted = typeof applyUpdate === 'function';
      if (!activeInput(descriptor.label_input_id)) {
        if (!attempted || isIntegratedUpdate(document, decoded)) return;
        const root = descriptor.object_kind === 'concept' ? 'entities' : 'edges';
        const record = document.getMap(root).get(descriptor.object_id);
        if (!(record instanceof Y.Map) || typeof record.get(descriptor.property) !== 'string') throw captureError('INVALID_REQUEST');
        assertScopedLabelUpdate(document, { identity: descriptor, record }, decoded);
        const command = { command_id: descriptor.command_id, command_kind: 'set-field', target_ids: [descriptor.object_id] };
        const origin = { source: 'connection', connection };
        document.transact((transaction) => {
          commands.set(transaction, command);
          applyUpdate(origin);
        }, origin);
        return;
      }
      const scope = ownedInput(connection, descriptor);
      const current = observedLabel(scope);
      if (!attempted) {
        finishMetadataCancellation(connection, scope, 'rejected', current.value);
        return;
      }
      if (isIntegratedUpdate(document, decoded)) {
        finishMetadataCancellation(connection, scope,
          current.record === scope.record && current.value !== null ? 'unchanged' : 'rejected', current.value);
        return;
      }
      if ((current.record !== scope.record || current.value === null) && scope.record._item?.deleted !== true) {
        throw captureError('INVALID_REQUEST');
      }
      assertScopedLabelUpdate(document, scope, decoded);
      const cancellation = { completed: false };
      const command = {
        command_id: descriptor.command_id, command_kind: 'set-field', target_ids: [scope.identity.object_id],
        label_input_id: scope.identity.label_input_id, cancellation,
      };
      const origin = { source: 'connection', connection };
      document.transact((transaction) => {
        commands.set(transaction, command);
        applyUpdate(origin);
      }, origin);
      if (!cancellation.completed) throw captureError('INVALID_REQUEST');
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
      const scope = command?.label_input_id === undefined ? null
        : activeInput(command.label_input_id, captured ? Date.parse(captured.occurred_at) : Date.now());
      if (!captured) {
        if (command?.cancellation && scope) {
          const current = observedLabel(scope);
          finishMetadataCancellation(transaction.origin.connection, scope,
            current.record === scope.record && current.value !== null ? 'unchanged' : 'rejected', current.value);
        }
        if (command?.cancellation) {
          command.cancellation.completed = true;
        }
        return;
      }
      transactions.delete(transaction);
      for (const change of captured.changes) {
        const properties = change.property === 'record'
          ? (change.object_kind === 'concept' ? ['label'] : ['label_forward', 'label_backward']) : [change.property];
        for (const property of properties) {
          for (const id of fieldInputs.get(fieldKey(change.object_kind, change.object_id, property)) ?? []) {
            const other = activeInput(id, Date.parse(captured.occurred_at));
            if (other && id !== scope?.identity.label_input_id) other.intervened = true;
          }
        }
      }
      if (scope && !scope.contributed) {
        append({ ...scope.identity, kind: 'label-input-start', actor: scope.actor,
          occurred_at: scope.occurred_at, before: scope.before, intervened_before_first_edit: scope.intervened });
        scope.contributed = true;
      }
      if (scope) {
        scope.latestEditAt = Date.parse(captured.occurred_at);
        scheduleExpiry(scope);
      }
      const groups = actionGroups(captured.changes);
      const targets = commandTargets(command, groups, captured.changes);
      if (groups.length === 1 && groups[0].kind === 'move' && command?.positions && targets === command.target_ids) {
        const group = groups[0];
        const changed = new Map(group.changes.map((change) => [change.object_id, change]));
        group.changes = targets.map((id) => changed.get(id) ?? command.positions.get(id));
        if (command.command_kind === 'layout') group.kind = 'layout';
      }
      const commandId = command?.command_id ?? randomUUID();
      let restoration;
      for (const group of groups) {
        const input = append({
          kind: 'action', action_id: randomUUID(),
          command_id: commandId, command_kind: group.kind, target_ids: targets,
          ...(scope ? { label_input_id: scope.identity.label_input_id } : {}),
          actor: captured.actor, occurred_at: captured.occurred_at, changes: group.changes,
        });
        if (command?.cancellation) restoration = input;
      }
      if (command?.cancellation && scope) {
        append({
          ...scope.identity, kind: 'label-input-cancel', actor: captured.actor, occurred_at: captured.occurred_at,
          restoration: { result: 'applied', action_id: restoration.action_id, value: captured.changes[0].after },
        });
        closeInput(scope);
      }
      if (command?.cancellation) {
        command.cancellation.completed = true;
      }
    },
    capture() {
      return Object.freeze([...pending.values()].map(({ input }) => input));
    },
    acknowledge(inputs) {
      for (const input of inputs) {
        const current = pending.get(input.capture_ordinal);
        if (current?.input !== input) continue;
        pending.delete(input.capture_ordinal);
        pendingBytes -= current.bytes;
      }
    },
  };
}
