import { isDeepStrictEqual } from 'node:util';
import { getChangedRecordIds, readGraphRecord } from './graph-records.js';

const excludedFields = new Set(['concept_uuid', 'arrow_uuid', 'has_wiki', 'wiki_content', 'created_at', 'updated_at', 'iid']);

export function durableGraphRecord(record, id, idField) {
  const value = readGraphRecord(record);
  const result = { [idField]: String(id) };
  for (const [field, fieldValue] of Object.entries(value)) {
    if (!excludedFields.has(field)) result[field] = fieldValue;
  }
  return result;
}

function cacheRecord(record) {
  return { record, typed: record.get('typed'), common: new Map(record.entries()), typedValues: new Map(record.get('typed').entries()) };
}

function cachedDurableRecord(previous, id, idField) {
  const value = { [idField]: id };
  for (const [field, item] of previous.common) {
    if (field === 'position') {
      value.position_x = item.x;
      value.position_y = item.y;
    } else if (field !== 'typed' && !excludedFields.has(field)) value[field] = item;
  }
  for (const [field, item] of previous.typedValues) {
    if (!excludedFields.has(field)) value[field] = item;
  }
  return value;
}

// Each immutable marker is its own acknowledgement token. Its scope also fences
// a field against a replacement that happens to use the same type name.
export function observeGraphRecords(document, name, pending, markChanged, isIgnored, beginCapture) {
  const root = document.getMap(name);
  const cache = new Map([...root].map(([id, record]) => [String(id), cacheRecord(record)]));
  const observer = (events, transaction) => {
    const ignored = isIgnored(transaction);
    const captureChange = ignored ? null : beginCapture?.(transaction);
    const objectKind = name === 'entities' ? 'concept' : 'arrow';
    const idField = name === 'entities' ? 'concept_uuid' : 'arrow_uuid';
    const labelField = name === 'entities' ? 'label' : 'label_forward';
    const eventsById = new Map();
    for (const event of events) {
      if (event.target === root) continue;
      const id = String(event.path[0]);
      let recordEvents = eventsById.get(id);
      if (!recordEvents) { recordEvents = []; eventsById.set(id, recordEvents); }
      recordEvents.push(event);
    }
    for (const id of getChangedRecordIds(events, root)) {
      const record = root.get(id);
      const previous = cache.get(id);
      if (ignored) {
        if (record) cache.set(id, cacheRecord(record));
        else cache.delete(id);
        continue;
      }
      const label = captureChange ? String(previous?.common.get(labelField) ?? record?.get(labelField) ?? '') : null;
      const version = document.__contentRevision + 1;
      if (!record) {
        if (previous) captureChange?.({
          object_id: id, object_kind: objectKind, label, property: 'record',
          before: cachedDurableRecord(previous, id, idField), after: null,
        });
        pending.set(id, { record: null, deletion: { version }, fields: new Map() });
        cache.delete(id);
        markChanged(transaction);
        continue;
      }
      if (!previous || previous.record !== record) {
        captureChange?.({
          object_id: id, object_kind: objectKind, label, property: 'record',
          before: previous ? cachedDurableRecord(previous, id, idField) : null,
          after: durableGraphRecord(record, id, idField),
        });
        pending.set(id, { record, creation: { version, scope: record }, fields: new Map() });
        cache.set(id, cacheRecord(record));
        markChanged(transaction);
        continue;
      }
      let state = pending.get(id);
      const ensureState = () => {
        if (!state) { state = { record, fields: new Map() }; pending.set(id, state); }
        markChanged(transaction);
        return state;
      };
      const typed = record.get('typed');
      if (previous.typed !== typed) {
        const currentValues = new Map(typed.entries());
        const oldTypedFields = [...previous.typedValues.keys()];
        const changed = !isDeepStrictEqual(previous.typedValues, currentValues);
        if (changed) captureChange?.({
          object_id: id, object_kind: objectKind, label, property: 'typed',
          before: Object.fromEntries(previous.typedValues), after: Object.fromEntries(currentValues),
        });
        const priorReplacement = state?.replacement;
        const pendingTypedFields = [...(state?.fields ?? [])].filter(([, marker]) => marker.scope === previous.typed).map(([field]) => field);
        const hadPendingTyped = pendingTypedFields.length > 0;
        if (changed || priorReplacement || hadPendingTyped) {
          const values = Object.fromEntries(currentValues);
          for (const field of [...oldTypedFields, ...pendingTypedFields, ...Object.keys(priorReplacement?.values ?? {})]) {
            if (field !== 'type_name' && !currentValues.has(field)) values[field] = null;
          }
          ensureState().replacement = { version, scope: typed, values: structuredClone(values) };
        }
        if (state) {
          for (const [field, marker] of state.fields) {
            if (marker.scope === previous.typed) state.fields.delete(field);
          }
        }
        previous.typed = typed;
        previous.typedValues = currentValues;
      }
      for (const event of eventsById.get(id) ?? []) {
        const isCommon = event.target === record;
        if (!isCommon && event.target !== typed) continue;
        const values = isCommon ? previous.common : previous.typedValues;
        for (const field of event.changes.keys.keys()) {
          if (field === 'typed' || field === 'type_name' || excludedFields.has(field)) continue;
          const present = event.target.has(field);
          const value = event.target.get(field);
          if (values.has(field) === present && isDeepStrictEqual(values.get(field), value)) continue;
          captureChange?.({
            object_id: id, object_kind: objectKind, label, property: field,
            before: values.has(field) ? values.get(field) : null, after: present ? value : null,
          });
          ensureState().fields.set(field, { version, scope: event.target, value: present ? structuredClone(value) : null });
          if (present) values.set(field, value);
          else values.delete(field);
        }
      }
      previous.common.set('typed', typed);
    }
  };
  root.observeDeep(observer);
  return () => root.unobserveDeep(observer);
}

export function captureGraphRecords(document, name, pending, idField, deletedConcepts = new Set()) {
  const values = [];
  const deleted = [];
  const tokens = new Map();
  for (const [id, state] of pending) {
    tokens.set(id, { record: state.record, creation: state.creation, deletion: state.deletion,
      replacement: state.replacement, fields: new Map(state.fields) });
    const record = document.getMap(name).get(id);
    if (!record) { deleted.push(id); continue; }
    if (name === 'edges' && (deletedConcepts.has(record.get('source_concept_uuid')) || deletedConcepts.has(record.get('target_concept_uuid')))) {
      deleted.push(id);
      continue;
    }
    const value = state.creation ? durableGraphRecord(record, id, idField) : { [idField]: id };
    // Earlier queued creations may already contain values absent from this snapshot.
    // Keep their explicit clears even while sending the complete initial record.
    if (state.replacement) Object.assign(value, structuredClone(state.replacement.values));
    for (const [field, marker] of state.fields) {
      if (field === 'position') {
        value.position_x = marker.value.x;
        value.position_y = marker.value.y;
      } else value[field] = structuredClone(marker.value);
    }
    values.push(value);
  }
  return { values, deleted, tokens };
}

export function acknowledgeGraphRecords(pending, tokens) {
  for (const [id, captured] of tokens) {
    const current = pending.get(id);
    if (!current || current.record !== captured.record) continue;
    if (current.creation === captured.creation) delete current.creation;
    if (current.deletion === captured.deletion) delete current.deletion;
    if (current.replacement === captured.replacement) delete current.replacement;
    for (const [field, marker] of captured.fields) {
      if (current.fields.get(field) === marker) current.fields.delete(field);
    }
    if (!current.creation && !current.deletion && !current.replacement && !current.fields.size) pending.delete(id);
  }
}
