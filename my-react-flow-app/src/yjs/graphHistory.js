import * as Y from 'yjs';
import { followRedone, spansOf } from './undoHistory.js';

const KIND = Object.freeze({ entities: 'concept', edges: 'arrow' });
const idKey = ({ client, clock }) => `${client}:${clock}`;
const fieldKey = ({ root, id, scope, field }) => `${root}|${id}|${scope}|${field}`;

/** The newest value Yjs holds under `key` of a map, also when the map or the key was deleted but is still retained. */
export function readLatest(type, key) {
  return type?._map.get(key)?.content.getContent().at(-1);
}

/**
 * Reads what one graph undo or redo step (a Yjs `StackItem` over `entities` and
 * `edges`) did to records, from the structs it covers. Yjs has no API for this;
 * what it relies on is pinned in `yjsUndoInternals.test.js`.
 *
 * A struct is located as `{ root, id, scope, field }`: `scope` is 'record' (the
 * record itself, `field` null), 'field' (a field of the record) or 'typed' (an
 * attribute inside the record's `typed` map).
 */
export function createGraphHistoryReader(document) {
  const roots = { entities: document.getMap('entities'), edges: document.getMap('edges') };
  const rootName = (type) => {
    if (type === roots.entities) return 'entities';
    return type === roots.edges ? 'edges' : null;
  };

  function locate(item) {
    const parent = item.parent;
    const top = rootName(parent);
    if (top) return { root: top, id: item.parentSub, scope: 'record', field: null };
    const parentItem = parent?._item;
    if (!parentItem) return null;
    const grandparent = parentItem.parent;
    const record = rootName(grandparent);
    if (record) return { root: record, id: parentItem.parentSub, scope: 'field', field: item.parentSub };
    const grandparentItem = grandparent?._item;
    const owner = rootName(grandparentItem?.parent);
    if (owner && parentItem.parentSub === 'typed') {
      return { root: owner, id: grandparentItem.parentSub, scope: 'typed', field: item.parentSub };
    }
    return null;
  }

  /**
   * Every struct of the step that belongs to a record, with where it is and
   * whether it is part of the step's net effect: a struct the step both created
   * and deleted (`net` false) leaves no trace.
   */
  function scan(stackItem) {
    const read = (deleteSet, other) => spansOf(document, deleteSet)
      .map((span) => ({
        ...span,
        location: locate(span.item),
        net: !Y.isDeleted(other, Y.createID(span.client, span.clock)),
      }))
      .filter((span) => span.location !== null);
    return {
      insertions: read(stackItem.insertions, stackItem.deletions),
      deletions: read(stackItem.deletions, stackItem.insertions),
    };
  }

  /** The map of a record: the live one from the document, or the retained one of a deleted record of the step. */
  function recordTypes(scanned) {
    const types = new Map();
    for (const { item, location, net } of scanned.deletions) {
      if (location.scope === 'record' && net) types.set(`${location.root}|${location.id}`, item.content.type);
    }
    return (root, id) => roots[root].get(id) ?? types.get(`${root}|${id}`);
  }

  /** IDs of the records among `spans` of one root map (net effect only). */
  const idsOf = (spans, root, filter = () => true) => spans
    .filter(({ location, net }) => net && location.scope === 'record' && location.root === root && filter(location.id))
    .map(({ location }) => String(location.id));

  /** The struct that holds the live value of a field, or null when it has none. */
  function liveItem({ root, id, scope, field }) {
    const rootMap = roots[root];
    let item;
    if (scope === 'record') item = rootMap._map.get(id);
    else {
      const record = rootMap.get(id);
      item = (scope === 'field' ? record : record?.get('typed'))?._map.get(field);
    }
    return item && !item.deleted ? item : null;
  }

  /** The fields (and records) the step changed in the end, by key. */
  function touchedFields(scanned) {
    const touched = new Map();
    for (const { item, location, net } of [...scanned.insertions, ...scanned.deletions]) {
      if (net && item.parentSub !== null) touched.set(fieldKey(location), location);
    }
    return touched;
  }

  /**
   * What the step is about, by ID. `concepts`: those whose record or fields it
   * changed; a step that changed only arrows (create, delete, rename or flip an
   * arrow) is about the two ends of those arrows. `arrows`: the arrows of a step
   * that changed only arrows, otherwise none. Read before the step runs, while
   * the retained records of what it is about to bring back and the live ones of
   * what it is about to remove are all still there.
   */
  function affectedRecords(touched, scanned) {
    const concepts = new Set();
    const arrows = new Set();
    const arrowEnds = new Set();
    const typeOf = recordTypes(scanned);
    for (const { root, id } of touched.values()) {
      if (root === 'entities') {
        concepts.add(String(id));
        continue;
      }
      arrows.add(String(id));
      const arrow = typeOf(root, id);
      for (const end of [readLatest(arrow, 'source_concept_uuid'), readLatest(arrow, 'target_concept_uuid')]) {
        if (end !== undefined) arrowEnds.add(String(end));
      }
    }
    return concepts.size > 0
      ? { concepts: [...concepts], arrows: [] }
      : { concepts: [...arrowEnds], arrows: [...arrows] };
  }

  const liveIds = (touched) => new Map([...touched].map(([key, location]) => [key, liveItem(location)?.id ?? null]));

  /**
   * The touched fields the undo or redo left alone: the struct that holds the
   * value is the same one as before. Whole-record and whole-`typed` entries
   * stand for their fields.
   */
  function skippedFields(touched, before, after) {
    const unchanged = [...touched].filter(([key]) => {
      const left = before.get(key);
      const right = after.get(key);
      return left === right || (left && right && Y.compareIDs(left, right));
    }).map(([, location]) => location);
    const whole = new Set(unchanged.filter((location) => location.scope === 'record').map(({ root, id }) => `${root}|${id}`));
    const typed = new Set(unchanged.filter((location) => location.scope === 'field' && location.field === 'typed')
      .map(({ root, id }) => `${root}|${id}`));
    return unchanged
      .filter(({ root, id, scope }) => scope === 'record' || !whole.has(`${root}|${id}`))
      .filter(({ root, id, scope }) => scope !== 'typed' || !typed.has(`${root}|${id}`))
      .map(({ root, id, field }) => ({ kind: KIND[root], id: String(id), field }));
  }

  /**
   * The struct IDs this step made: what it inserted, and the struct that replaced
   * each once an undo or redo restored it (`item.redone`). Anything else, also a
   * struct this tab's other steps restored, is someone else's: a restored
   * struct is new but still holds their value.
   */
  function madeBy(stackItem) {
    const ids = new Set();
    for (const { item } of spansOf(document, stackItem.insertions)) {
      ids.add(idKey(item.id));
      ids.add(idKey(followRedone(document, item).id));
    }
    return ids;
  }

  /**
   * Edges that connect to a node the step created, though this tab's history
   * did not make them: undoing the create would leave them dangling. A node the
   * step created is one a redo of a delete is about to delete just the same.
   */
  function foreignEdges(stackItem, scanned) {
    const created = new Set(idsOf(scanned.insertions, 'entities', (id) => roots.entities.has(id)));
    if (created.size === 0) return [];
    let own = null;
    const isOwn = (item) => (own ??= madeBy(stackItem)).has(idKey(item.id));
    const foreign = [];
    for (const [id, edge] of roots.edges) {
      const connected = created.has(String(edge.get('source_concept_uuid'))) || created.has(String(edge.get('target_concept_uuid')));
      if (connected && !isOwn(edge._item)) foreign.push(String(id));
    }
    return foreign;
  }

  /**
   * Edges the step would bring back whose other endpoint will not exist: it is
   * not in the graph and not restored by the same step. Returns their IDs and
   * every struct of theirs among the step's deletions.
   */
  function deadEdges(scanned) {
    const restoredNodes = new Set(idsOf(scanned.deletions, 'entities'));
    const exists = (endpoint) => endpoint === undefined || roots.entities.has(String(endpoint)) || restoredNodes.has(String(endpoint));
    const ids = new Set();
    for (const { item, location, net } of scanned.deletions) {
      if (!net || location.scope !== 'record' || location.root !== 'edges' || roots.edges.has(location.id)) continue;
      const edge = item.content.type;
      if (!exists(readLatest(edge, 'source_concept_uuid')) || !exists(readLatest(edge, 'target_concept_uuid'))) ids.add(String(location.id));
    }
    return { ids, spans: scanned.deletions.filter(({ location }) => location.root === 'edges' && ids.has(String(location.id))) };
  }

  /** The records restoring the step would add, for the capacity check. */
  function restoredRecords(scanned, dead) {
    return {
      entityIds: idsOf(scanned.deletions, 'entities'),
      edgeIds: idsOf(scanned.deletions, 'edges', (id) => !dead.ids.has(String(id))),
    };
  }

  /**
   * Records whose `typed` map the step replaced (a type change) while someone
   * else has since changed an attribute in the live one. Undoing would delete
   * their attribute with the map. Returns the structs of those `typed` maps on
   * both sides of the step.
   */
  function typedConflicts(stackItem, scanned) {
    let own = null;
    const conflicted = new Set();
    for (const { item, location, net } of scanned.insertions) {
      if (!net || location.scope !== 'field' || location.field !== 'typed') continue;
      // A record the step created is deleted as a whole; its attributes are no concern of this rule.
      if (Y.isDeleted(stackItem.insertions, item.parent._item.id)) continue;
      const typed = roots[location.root].get(location.id)?.get('typed');
      if (!typed || followRedone(document, item) !== typed._item) continue;
      for (const latest of typed._map.values()) {
        if (latest.deleted) continue;
        if (!(own ??= madeBy(stackItem)).has(idKey(latest.id))) conflicted.add(`${location.root}|${location.id}`);
      }
    }
    const inConflict = ({ location }) => (location.scope === 'typed' || (location.scope === 'field' && location.field === 'typed'))
      && conflicted.has(`${location.root}|${location.id}`);
    return {
      insertions: scanned.insertions.filter(inConflict),
      deletions: scanned.deletions.filter(inConflict),
    };
  }

  return {
    scan, recordTypes, idsOf, touchedFields, affectedRecords, liveIds, skippedFields, foreignEdges, deadEdges, restoredRecords, typedConflicts,
  };
}
