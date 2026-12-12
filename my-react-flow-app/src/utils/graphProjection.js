import { calculateNodeDistances } from './graphTraversal';
import { isNodeUnfinished } from './nodeValidation';

const NODE_DATA_STYLE = {
  color: '#333',
  borderRadius: '8px',
  padding: '8px',
  fontSize: '12px',
  width: 160,
  whiteSpace: 'pre-wrap',
  boxShadow: '0 4px 8px rgba(0, 0, 0, 0.1)',
};

export function getVisibleGraphEntities(entities, schemaReady, graphSubset) {
  const allowed = new Set(graphSubset.assignedValues);
  if (!schemaReady || (graphSubset.fieldName && allowed.size === 0)) return [];
  if (!graphSubset.fieldName) return entities;
  return entities.filter((entity) => {
    const raw = entity[graphSubset.fieldName];
    const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return values.length === 0 || values.some((value) => allowed.has(value));
  });
}

function sameArray(left, right) {
  return left?.length === right.length && right.every((value, index) => value === left[index]);
}

function sameFields(left, right) {
  if (!left) return false;
  const keys = Object.keys(right);
  return Object.keys(left).length === keys.length && keys.every((key) => Object.is(left[key], right[key]));
}

function positiveDimension(value, fallback) {
  const dimension = Number(value);
  return Number.isFinite(dimension) && dimension > 0 ? dimension : fallback;
}

function nodeGeometry(node) {
  return {
    x: node.position.x,
    y: node.position.y,
    width: positiveDimension(node.measured?.width ?? node.width, 160),
    height: positiveDimension(node.measured?.height ?? node.height, 80),
  };
}

// React Flow positions cards by their top-left corner. Keep the existing
// top/bottom/left/right tie order when choosing the closest measured boundaries.
export function getEdgeHandles(sourceNode, targetNode) {
  const source = nodeGeometry(sourceNode);
  const target = nodeGeometry(targetNode);
  const sourceHandles = [
    [source.x + source.width / 2, source.y, 'top'],
    [source.x + source.width / 2, source.y + source.height, 'bottom'],
    [source.x, source.y + source.height / 2, 'left'],
    [source.x + source.width, source.y + source.height / 2, 'right'],
  ];
  const targetHandles = [
    [target.x + target.width / 2, target.y, 'target-top'],
    [target.x + target.width / 2, target.y + target.height, 'target-bottom'],
    [target.x, target.y + target.height / 2, 'target-left'],
    [target.x + target.width, target.y + target.height / 2, 'target-right'],
  ];
  let minDistance = Infinity;
  let sourceHandle = 'right';
  let targetHandle = 'target-left';
  for (const sourcePoint of sourceHandles) {
    for (const targetPoint of targetHandles) {
      const distance = Math.hypot(targetPoint[0] - sourcePoint[0], targetPoint[1] - sourcePoint[1]);
      if (distance < minDistance) {
        minDistance = distance;
        sourceHandle = sourcePoint[2];
        targetHandle = targetPoint[2];
      }
    }
  }
  return { sourceHandle, targetHandle };
}

export function applyNodeDistances(nodes, distances) {
  let changed = false;
  const next = nodes.map((node) => {
    const distance = distances ? (distances.get(node.id) ?? Infinity) : null;
    if (Object.is(node.data.distance, distance)) return node;
    changed = true;
    return { ...node, data: { ...node.data, distance } };
  });
  return changed ? next : nodes;
}

const NO_HIDDEN_NEIGHBOURS = new Map();

/**
 * For each shown concept, the ids of the concepts the filter hides that are related to it through any relation
 * (design section 7). A concept outside the team subset is never counted, and a neighbour is listed once however
 * many relations join them. Returns `previous` when nothing changed, so the cards' atom is not republished.
 */
export function collectHiddenNeighbours(graphEdges, subsetIds, shownIds, previous) {
  const next = new Map();
  const add = (shown, hidden) => {
    const ids = next.get(shown);
    if (!ids) next.set(shown, [hidden]);
    else if (!ids.includes(hidden)) ids.push(hidden);
  };
  for (const edge of graphEdges) {
    const source = String(edge.source_concept_uuid);
    const target = String(edge.target_concept_uuid);
    if (!subsetIds.has(source) || !subsetIds.has(target)) continue;
    const sourceShown = shownIds.has(source);
    const targetShown = shownIds.has(target);
    if (sourceShown && !targetShown) add(source, target);
    else if (targetShown && !sourceShown) add(target, source);
  }
  if (next.size === 0) return NO_HIDDEN_NEIGHBOURS;
  // A concept whose list did not change keeps its array, so only its own card sees a new answer.
  let same = previous?.size === next.size;
  for (const [id, ids] of next) {
    const before = previous?.get(id);
    if (before?.length === ids.length && ids.every((value, index) => value === before[index])) next.set(id, before);
    else same = false;
  }
  return same ? previous : next;
}

// One instance belongs to one canvas/document. Every cache below retains only
// the current visible records, geometry and one selection-distance result.
export function createGraphProjection() {
  let previousInputs;
  let snapshot;
  let records = new Map();
  let normalizedRecords = new Map();
  let styles = new Map();
  let subtitleAttributes = new Map();
  let appliedRecords = new Map();
  let appliedSnapshot;
  let coordinateChanges = new Set();
  let distanceInputs;
  let distances = null;
  let incidentEdges = new Map();
  let incidentTopology;
  let geometries = new Map();
  let renderedRecords = new Map();
  let renderedEdges = [];
  let renderedSourceEdges;
  let renderedTopology;
  let renderedDistances;
  let renderedCcnId;
  let renderedEditingEdgeId;
  let renderedSelectedEdgeId;

  /**
   * Two sets of concepts come out of one call. `subsetEntityIds` is what the team may see (the knowledge base's
   * subset field); the wiki, link suggestions, Changes links and undo use it. `shownEntityIds` is what the canvas
   * draws: the subset narrowed by the filter. Cards, drawn relations and distances come from the shown ones.
   * `shownEntityIds` in the inputs is the filter's view (`null`: no filter); a concept outside the subset is
   * never shown, whatever the view says. With no filter, `shownEntityIds` is `subsetEntityIds` itself.
   */
  function prepare(inputs) {
    const { entities, graphEdges, schema, schemaReady, graphSubset, getEntityStyle, getSubtitleAttributes,
      shownEntityIds: filterShownIds = null } = inputs;
    const inputKeys = [entities, graphEdges, schema, schemaReady, graphSubset.fieldName,
      graphSubset.assignedValues, getEntityStyle, getSubtitleAttributes, filterShownIds];
    if (sameArray(previousInputs, inputKeys)) return snapshot;
    const styleChanged = previousInputs?.[6] !== getEntityStyle;
    const subtitlesChanged = previousInputs?.[7] !== getSubtitleAttributes;
    const schemaChanged = previousInputs?.[2] !== schema;
    if (styleChanged) styles = new Map();
    if (subtitlesChanged) subtitleAttributes = new Map();
    const subset = getVisibleGraphEntities(entities, schemaReady, graphSubset);
    const subsetUnchanged = snapshot?.subsetEntityIds.size === subset.length
      && subset.every((entity) => snapshot.subsetEntityIds.has(String(entity.concept_uuid)));
    const subsetEntityIds = subsetUnchanged
      ? snapshot.subsetEntityIds : new Set(subset.map((entity) => String(entity.concept_uuid)));
    const visible = filterShownIds === null
      ? subset : subset.filter((entity) => filterShownIds.has(String(entity.concept_uuid)));
    const shownEntities = sameArray(snapshot?.shownEntities, visible) ? snapshot.shownEntities : visible;
    const membershipUnchanged = snapshot?.shownEntityIds.size === visible.length
      && visible.every((entity) => snapshot.shownEntityIds.has(String(entity.concept_uuid)));
    let shownIds;
    if (filterShownIds === null) shownIds = subsetEntityIds;
    else if (membershipUnchanged && snapshot.shownEntityIds !== snapshot.subsetEntityIds) shownIds = snapshot.shownEntityIds;
    else shownIds = new Set(visible.map((entity) => String(entity.concept_uuid)));
    const topologyNodes = membershipUnchanged && shownIds === snapshot.shownEntityIds ? snapshot.topologyNodes
      : Array.from(shownIds, (id) => ({ id }));
    const subtitleSchemaKey = schemaChanged || !snapshot ? JSON.stringify(
      (schema?.concept_types ?? []).map((type) => [type.type_name,
        Array.isArray(type.subtitle_attributes) ? type.subtitle_attributes : []]),
    ) : snapshot.subtitleSchemaKey;
    const nextRecords = new Map();
    const nextMeasurementKeys = new Map();
    const visibleTypes = new Set();
    for (const entity of shownEntities) {
      const id = String(entity.concept_uuid);
      const previous = records.get(id);
      visibleTypes.add(entity.type_name);
      let record = previous;
      if (!previous || previous.entity !== entity || styleChanged || subtitlesChanged || schemaChanged) {
        if (!styles.has(entity.type_name)) styles.set(entity.type_name, getEntityStyle(entity.type_name));
        if (!subtitleAttributes.has(entity.type_name)) {
          subtitleAttributes.set(entity.type_name, getSubtitleAttributes(entity.type_name));
        }
        const style = styles.get(entity.type_name);
        const measurementKey = JSON.stringify(subtitleAttributes.get(entity.type_name)
          .map((name) => [name, entity[name] ?? null]));
        const data = {
          ...NODE_DATA_STYLE,
          label: entity.label ?? 'Untitled',
          background: style.bg_color,
          icon: style.icon,
          entityType: entity.type_name,
          entityColor: style.color,
          border: `2px solid ${style.color}`,
          isUnfinished: isNodeUnfinished(entity, schema),
          subtitleMeasurementRequestKey: JSON.stringify([subtitleSchemaKey, measurementKey]),
        };
        const projectedData = sameFields(previous?.data, data) ? previous.data : data;
        record = { entity, measurementKey, data: projectedData,
          dataKeys: projectedData === previous?.data ? previous.dataKeys : Object.keys(projectedData) };
      }
      nextRecords.set(id, record);
      nextMeasurementKeys.set(id, record.measurementKey);
    }
    for (const type of styles.keys()) if (!visibleTypes.has(type)) styles.delete(type);
    for (const type of subtitleAttributes.keys()) if (!visibleTypes.has(type)) subtitleAttributes.delete(type);
    const measurementKeysUnchanged = snapshot?.subtitleMeasurementKeysById.size === nextMeasurementKeys.size
      && Array.from(nextMeasurementKeys).every(([id, key]) => snapshot.subtitleMeasurementKeysById.get(id) === key);
    const subtitleMeasurementKeysById = measurementKeysUnchanged
      ? snapshot.subtitleMeasurementKeysById : nextMeasurementKeys;

    let normalizedGraphEdges = snapshot?.normalizedGraphEdges;
    let topologyEdges = snapshot?.topologyEdges;
    if (!snapshot || graphEdges !== previousInputs[1] || shownIds !== snapshot.shownEntityIds) {
      const nextNormalized = [];
      const nextNormalizedRecords = new Map();
      for (const edge of graphEdges) {
        const id = String(edge.arrow_uuid);
        const source = String(edge.source_concept_uuid);
        const target = String(edge.target_concept_uuid);
        if (!shownIds.has(source) || !shownIds.has(target)) continue;
        const previous = normalizedRecords.get(id);
        let normalized = previous?.normalized;
        if (previous?.raw !== edge) {
          const candidate = { ...edge, id, source, target };
          if (!sameFields(normalized, candidate)) normalized = candidate;
        }
        nextNormalized.push(normalized);
        nextNormalizedRecords.set(id, previous?.raw === edge ? previous : { raw: edge, normalized });
      }
      normalizedGraphEdges = sameArray(snapshot?.normalizedGraphEdges, nextNormalized)
        ? snapshot.normalizedGraphEdges : nextNormalized;
      const sameTopology = topologyEdges?.length === nextNormalized.length && nextNormalized.every((edge, index) => (
        edge.id === topologyEdges[index].id && edge.source === topologyEdges[index].source
        && edge.target === topologyEdges[index].target
      ));
      if (!sameTopology) topologyEdges = nextNormalized.map(({ id, source, target }) => ({ id, source, target }));
      normalizedRecords = nextNormalizedRecords;
    }
    let hiddenNeighbours = NO_HIDDEN_NEIGHBOURS;
    if (filterShownIds !== null) {
      hiddenNeighbours = snapshot && graphEdges === previousInputs[1] && subsetEntityIds === snapshot.subsetEntityIds
        && shownIds === snapshot.shownEntityIds ? snapshot.hiddenNeighbours
        : collectHiddenNeighbours(graphEdges, subsetEntityIds, shownIds, snapshot?.hiddenNeighbours);
    }
    records = nextRecords;
    previousInputs = inputKeys;
    snapshot = { shownEntities, subsetEntityIds, shownEntityIds: shownIds, hiddenNeighbours, topologyNodes, topologyEdges, normalizedGraphEdges,
      subtitleSchemaKey, subtitleMeasurementKeysById, records: nextRecords };
    return snapshot;
  }

  function projectNodes(input, currentNodes, onSubtitleMeasured) {
    // Prepare may run for an abandoned React render. Coordinates advance only
    // when the controlled-node updater consumes that source snapshot. Replaying
    // the same updater in StrictMode must still apply the same coordinate edit.
    if (appliedSnapshot !== input) {
      coordinateChanges = new Set();
      for (const [id, record] of input.records) {
        const previous = appliedRecords.get(id)?.entity;
        if (!previous || previous.position_x !== record.entity.position_x
          || previous.position_y !== record.entity.position_y) coordinateChanges.add(id);
      }
      appliedRecords = input.records;
      appliedSnapshot = input;
    }
    const currentById = new Map(currentNodes.map((node) => [node.id, node]));
    let changed = currentNodes.length !== input.shownEntities.length;
    const next = input.shownEntities.map((entity, index) => {
      const id = String(entity.concept_uuid);
      const current = currentById.get(id);
      const record = input.records.get(id);
      const desired = record.data;
      const dataChanged = !current || current.data.onSubtitleMeasured !== onSubtitleMeasured
        || record.dataKeys.some((key) => !Object.is(current.data[key], desired[key]));
      let position = current?.position ?? { x: 0, y: 0 };
      if ((!current || coordinateChanges.has(id)) && Number.isFinite(entity.position_x)
        && Number.isFinite(entity.position_y)
        && (position.x !== entity.position_x || position.y !== entity.position_y)) {
        position = { x: entity.position_x, y: entity.position_y };
      }
      const node = current && !dataChanged && position === current.position ? current : {
        ...current,
        id,
        type: 'custom',
        position,
        selected: current?.selected ?? false,
        data: dataChanged ? { ...current?.data, ...desired, onSubtitleMeasured } : current.data,
      };
      if (node !== currentNodes[index]) changed = true;
      return node;
    });
    return changed ? next : currentNodes;
  }

  function getDistances(input, selectedId) {
    const id = selectedId == null ? null : String(selectedId);
    const keys = [input.topologyNodes, input.topologyEdges, id];
    if (!sameArray(distanceInputs, keys)) {
      distances = id === null ? null : calculateNodeDistances(id, input.topologyNodes, input.topologyEdges);
      distanceInputs = keys;
    }
    return distances;
  }

  function projectEdges(input, nodes, nodeDistances, selectedId, editingEdgeId = null, selectedEdgeId = null) {
    if (incidentTopology !== input.topologyEdges) {
      incidentEdges = new Map();
      for (const edge of input.topologyEdges) {
        for (const id of [edge.source, edge.target]) {
          if (!incidentEdges.has(id)) incidentEdges.set(id, new Set());
          incidentEdges.get(id).add(edge.id);
        }
      }
      incidentTopology = input.topologyEdges;
    }
    const dirtyHandles = new Set();
    let membershipChanged = geometries.size !== nodes.length;
    for (const node of nodes) {
      const previous = geometries.get(node.id);
      if (previous?.node === node) continue;
      if (!previous) membershipChanged = true;
      const geometry = nodeGeometry(node);
      if (!previous || !sameFields(previous.geometry, geometry)) {
        for (const edgeId of incidentEdges.get(node.id) ?? []) dirtyHandles.add(edgeId);
      }
      geometries.set(node.id, { node, geometry });
    }
    if (membershipChanged) {
      const ids = new Set(nodes.map((node) => node.id));
      for (const id of geometries.keys()) if (!ids.has(id)) geometries.delete(id);
    }

    // Pointer movement changes only endpoint geometry. Do not inspect unrelated
    // relationships, rebuild their cache records, or allocate an edge array
    // unless a chosen handle actually changes. Published arrays stay immutable.
    if (!membershipChanged && renderedSourceEdges === input.normalizedGraphEdges
      && renderedTopology === input.topologyEdges && renderedDistances === nodeDistances
      && renderedCcnId === selectedId && renderedEditingEdgeId === editingEdgeId && renderedSelectedEdgeId === selectedEdgeId) {
      let nextEdges = renderedEdges;
      for (const id of dirtyHandles) {
        const previous = renderedRecords.get(id);
        if (!previous) continue;
        const handles = getEdgeHandles(geometries.get(previous.source).node, geometries.get(previous.target).node);
        if (handles.sourceHandle === previous.handles.sourceHandle
          && handles.targetHandle === previous.handles.targetHandle) continue;
        if (nextEdges === renderedEdges) nextEdges = renderedEdges.slice();
        const rendered = { ...previous.rendered, ...handles };
        nextEdges[previous.index] = rendered;
        renderedRecords.set(id, { ...previous, handles, rendered });
      }
      renderedEdges = nextEdges;
      return renderedEdges;
    }

    const nextRecords = new Map();
    const nextEdges = [];
    for (const edge of input.normalizedGraphEdges) {
      const sourceNode = geometries.get(edge.source)?.node;
      const targetNode = geometries.get(edge.target)?.node;
      if (!sourceNode || !targetNode) continue;
      const previous = renderedRecords.get(edge.id);
      const endpointsChanged = !previous || previous.source !== edge.source || previous.target !== edge.target;
      const handles = endpointsChanged || dirtyHandles.has(edge.id)
        ? getEdgeHandles(sourceNode, targetNode) : previous.handles;
      const sourceDistance = nodeDistances?.get(edge.source) ?? Infinity;
      const targetDistance = nodeDistances?.get(edge.target) ?? Infinity;
      const connected = sourceDistance === 0 || targetDistance === 0;
      const distant = selectedId != null && sourceDistance > 1 && targetDistance > 1;
      const flipped = edge.flipped_direction === true;
      // The inline input owns the live text while this SVG label is hidden.
      // Keep its display value stable instead of remeasuring every keystroke.
      const label = edge.id === editingEdgeId && previous ? previous.rendered.label
        : flipped ? (edge.label_backward || '') : (edge.label_forward || '');
      let rendered = previous?.rendered;
      if (endpointsChanged || previous.connected !== connected || previous.distant !== distant
        || previous.flipped !== flipped || rendered.label !== label || rendered.selected !== (edge.id === selectedEdgeId)
        || rendered.sourceHandle !== handles.sourceHandle || rendered.targetHandle !== handles.targetHandle) {
        const color = connected ? '#6b5e54' : distant ? '#e6e6e6' : '#a8a29e';
        const marker = previous && previous.connected === connected && previous.distant === distant
          && previous.flipped === flipped ? (rendered.markerStart ?? rendered.markerEnd) : { type: 'arrowclosed', color };
        const stylingUnchanged = previous && previous.connected === connected && previous.distant === distant;
        const pathStylingUnchanged = stylingUnchanged && rendered.selected === (edge.id === selectedEdgeId);
        rendered = {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label,
          type: 'default',
          animated: false,
          selected: edge.id === selectedEdgeId,
          ...handles,
          markerEnd: flipped ? undefined : marker,
          markerStart: flipped ? marker : undefined,
          style: pathStylingUnchanged ? rendered.style : {
            // Let React Flow's existing selected-edge CSS own the selected stroke.
            stroke: edge.id === selectedEdgeId ? undefined : connected ? '#6b5e54' : distant ? 'var(--distant-edge-color)' : '#a8a29e',
            strokeWidth: connected ? 2 : 1.5,
          },
          labelStyle: stylingUnchanged ? rendered.labelStyle : {
            fill: '#666', fontSize: '10px', fontWeight: 'normal', opacity: distant ? 0 : 1,
          },
          labelBgStyle: stylingUnchanged ? rendered.labelBgStyle : { fill: 'white', fillOpacity: distant ? 0 : 0.8 },
        };
      }
      const index = nextEdges.length;
      nextRecords.set(edge.id, previous?.rendered === rendered && previous.handles === handles
        && previous.index === index ? previous : {
          source: edge.source, target: edge.target, handles, connected, distant, flipped, rendered, index,
        });
      nextEdges.push(rendered);
    }
    renderedRecords = nextRecords;
    if (!sameArray(renderedEdges, nextEdges)) renderedEdges = nextEdges;
    renderedSourceEdges = input.normalizedGraphEdges;
    renderedTopology = input.topologyEdges;
    renderedDistances = nodeDistances;
    renderedCcnId = selectedId;
    renderedEditingEdgeId = editingEdgeId;
    renderedSelectedEdgeId = selectedEdgeId;
    return renderedEdges;
  }

  return { prepare, projectNodes, getDistances, projectEdges };
}
