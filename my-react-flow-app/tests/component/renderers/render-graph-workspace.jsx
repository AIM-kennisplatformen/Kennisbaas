import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Provider as JotaiProvider, createStore } from 'jotai';
import * as Y from 'yjs';

import { CustomNode } from '@/components/CustomNode';
import { GraphApiProvider } from '@/graph/GraphApiContext';
import { GraphCanvas } from '@/graph/GraphCanvas';
import { NodeMeasurementProvider } from '@/contexts/NodeMeasurementContext';
import { GraphContextMenu } from '@/components/GraphContextMenu';
import { DetailPanel } from '@/components/DetailPanel';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { DeleteConfirmationDialog } from '@/components/DeleteConfirmationDialog';
import { TodoDrawer } from '@/components/TodoDrawer';
import { TypeSelectorMenu } from '@/components/TypeSelectorMenu';
import { readSkipDeleteConfirm, writeSkipDeleteConfirm } from '@/utils/deleteConfirmationPreference';
import { YjsProvider } from '@/contexts/YjsContext';
import {
  edgesDataAtom,
  entityAtomFamily,
  entityIdsAtom,
  relationshipsAtom,
} from '@/store/knowledgeGraphAtoms';
import { activeKnowledgebaseContextAtom } from '@/store/schemaAtom';
import { getRelatedNodePlacement } from '@/utils/flowLayoutGeometry';
import { createEntityAndEdgeTransaction } from '@/yjs/graphTransactions';
import { CollaborationEditing, runUserMutation } from '@/collaboration/collaborationSession';

const DEFAULT_ENTITIES = [
  { concept_uuid: 'entity-a', type_name: 'musician', label: 'Luna Rivers', has_wiki: true, position_x: 40, position_y: 60 },
  { concept_uuid: 'entity-b', type_name: 'band', label: 'The Neon Collective', has_wiki: false, position_x: 320, position_y: 180 },
];
const DEFAULT_EDGES = [{
  arrow_uuid: 'edge-a-b',
  source_concept_uuid: 'entity-a',
  target_concept_uuid: 'entity-b',
  label_forward: 'member of',
  label_backward: 'has member',
  flipped_direction: false,
}];

function createAwareness() {
  let localState = {};
  return {
    getLocalState: () => localState,
    setLocalState: (nextState) => { localState = nextState; },
    getStates: () => new Map(),
    on: () => {},
    off: () => {},
  };
}

const NOOP = () => {};
const NODE_TYPES = { concept: CustomNode };
const DECLINE_CANVAS_DELETE = async () => false;

/**
 * Applies the canvas's edge changes to the stored relations, which are keyed by
 * `arrow_uuid`. GraphCanvas emits only `select` and `remove` edge changes
 * (plans/g6-port-contract.md §3). React Flow's `applyEdgeChanges` matched by
 * `id`, which these records lack, so edge selection used to stay set until the
 * next edge click; now a node or pane click clears it, as on the canvas.
 */
function applyEdgeChanges(changes, edges) {
  const selection = new Map();
  const removed = new Set();
  for (const change of changes) {
    if (change.type === 'select') selection.set(String(change.id), change.selected === true);
    else if (change.type === 'remove') removed.add(String(change.id));
  }
  let changed = false;
  const next = [];
  for (const edge of edges) {
    const id = String(edge.arrow_uuid);
    if (removed.has(id)) {
      changed = true;
      continue;
    }
    if (selection.has(id) && (edge.selected === true) !== selection.get(id)) {
      changed = true;
      next.push({ ...edge, selected: selection.get(id) });
    } else {
      next.push(edge);
    }
  }
  return changed ? next : edges;
}

export function GraphWorkspace({
  initialEntities = DEFAULT_ENTITIES,
  initialEdges = DEFAULT_EDGES,
  initialWiki = '# Luna Rivers',
  onNavigate = NOOP,
  onDocumentReady = NOOP,
  onEntitiesChange = NOOP,
  realDetailPanel = false,
  initialSelectedIds = [],
  confirmDeletes = false,
  schemaContext = null,
  // Opt-in: the drawer is fixed-position chrome that shifts everything rendered
  // after it, which moves the detail-panel wrapper over the graph pane. Only the
  // scenarios that assert on the todo list should pay for that.
  realTodoDrawer = false,
  editingState = CollaborationEditing.ENABLED,
}) {
  const [selectedId, setSelectedId] = useState(String(initialEntities[0].concept_uuid));
  const [entitiesState, setEntitiesState] = useState(initialEntities);
  const [edgesState, setEdgesState] = useState(initialEdges);
  const [selectedIds, setSelectedIds] = useState(() => new Set(initialSelectedIds));
  const [menuState, setMenuState] = useState(null);
  const createdCountRef = useRef(0);
  const [deleteRequest, setDeleteRequest] = useState({ open: false, ids: [] });
  const [tsmOpen, setTsmOpen] = useState(false);
  const pendingWikiNodeRef = useRef(null);
  const pendingNavigationRef = useRef(null);
  useEffect(() => () => clearTimeout(pendingNavigationRef.current), []);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  const collaborationSession = useMemo(() => ({
    editing: editingState,
    editBlockAt: editingState === CollaborationEditing.BLOCKED ? 0 : null,
  }), [editingState]);
  const userMutationGuard = useCallback(
    (mutation, options) => runUserMutation(collaborationSession, mutation, options),
    [collaborationSession],
  );
  const store = useMemo(() => {
    const nextStore = createStore();
    const ids = initialEntities.map((entity) => String(entity.concept_uuid));
    nextStore.set(entityIdsAtom, ids);
    if (schemaContext) nextStore.set(activeKnowledgebaseContextAtom, schemaContext);
    for (const entity of initialEntities) nextStore.set(entityAtomFamily(String(entity.concept_uuid)), entity);
    nextStore.set(relationshipsAtom, initialEdges);
    nextStore.set(edgesDataAtom, initialEdges);
    return nextStore;
  }, [initialEdges, initialEntities, schemaContext]);
  const ydoc = useMemo(() => {
    const document = new Y.Doc();
    const entities = document.getMap('entities');
    const entityIds = document.getArray('entityIds');
    const edges = document.getMap('edges');
    for (const entity of initialEntities) {
      const id = String(entity.concept_uuid);
      entities.set(id, entity);
      entityIds.push([id]);
    }
    for (const edge of initialEdges) edges.set(String(edge.arrow_uuid), edge);
    const primaryId = String(initialEntities[0].concept_uuid);
    document.getMap('wikis').set(primaryId, 'registered');
    document.getXmlElement(`wiki-root-${primaryId}`).setAttribute('seed-markdown', initialWiki);
    return document;
  }, [initialEdges, initialEntities, initialWiki]);
  const provider = useMemo(() => ({
    awareness: createAwareness(), document: ydoc, synced: true, on: NOOP, off: NOOP,
  }), [ydoc]);
  useEffect(() => {
    onDocumentReady(ydoc);
    return () => ydoc.destroy();
  }, [onDocumentReady, ydoc]);

  const yjs = useMemo(() => ({
    ydoc,
    provider,
    getInitialMarkdown(id) {
      return String(id) === String(initialEntities[0].concept_uuid) ? initialWiki : '';
    },
    getWikiXmlFragment(id) {
      return ydoc.getXmlElement(`wiki-root-${String(id)}`);
    },
    editingState,
    editBlockAt: collaborationSession.editBlockAt,
    userMutationGuard,
    canUserMutate: editingState !== CollaborationEditing.BLOCKED,
    updateEntityField(id, field, value) {
      return userMutationGuard(() => {
        const normalizedId = String(id);
        const entity = ydoc.getMap('entities').get(normalizedId);
        const nextEntity = { ...entity, [field]: value };
        ydoc.getMap('entities').set(normalizedId, nextEntity);
        store.set(entityAtomFamily(normalizedId), nextEntity);
        setEntitiesState((current) => {
          const next = current.map((item) => String(item.concept_uuid) === normalizedId ? nextEntity : item);
          onEntitiesChange(next);
          return next;
        });
      });
    },
  }), [collaborationSession.editBlockAt, editingState, initialEntities, initialWiki, onEntitiesChange, provider, store, userMutationGuard, ydoc]);

  const addEdge = ({ targetId }) => {
    let result = null;
    userMutationGuard(() => {
      if (!targetId || String(targetId) === selectedId) return;
      const normalizedTargetId = String(targetId);
      const existing = edgesState.find((edge) => (
        [edge.source_concept_uuid, edge.target_concept_uuid].includes(selectedId)
        && [edge.source_concept_uuid, edge.target_concept_uuid].includes(normalizedTargetId)
      ));
      if (existing) {
        result = existing;
        return;
      }
      const edge = {
        arrow_uuid: `edge-created-${createdCountRef.current}`,
        source_concept_uuid: selectedId,
        target_concept_uuid: normalizedTargetId,
        label_forward: '????', label_backward: '', type_name: 'generic_arrow', flipped_direction: false,
      };
      ydoc.getMap('edges').set(edge.arrow_uuid, edge);
      setEdgesState((current) => [...current, edge]);
      result = edge;
    });
    return result;
  };

  const appendEdge = (edge) => {
    let result = null;
    userMutationGuard(() => {
      ydoc.getMap('edges').set(String(edge.arrow_uuid), edge);
      setEdgesState((current) => [...current, edge]);
      result = edge;
    });
    return result;
  };

  const deleteEdge = (edgeId) => userMutationGuard(() => {
    ydoc.getMap('edges').delete(String(edgeId));
    setEdgesState((current) => current.filter((edge) => String(edge.arrow_uuid) !== String(edgeId)));
    setMenuState(null);
  });

  const deleteEntity = (entityId) => userMutationGuard(() => {
    const normalizedId = String(entityId);
    ydoc.getMap('entities').delete(normalizedId);
    const ids = ydoc.getArray('entityIds');
    store.set(entityIdsAtom, store.get(entityIdsAtom).filter((id) => String(id) !== normalizedId));
    store.set(entityAtomFamily(normalizedId), null);
    const index = ids.toArray().map(String).indexOf(normalizedId);
    if (index >= 0) ids.delete(index, 1);
    setEntitiesState((current) => current.filter((entity) => String(entity.concept_uuid) !== normalizedId));
    const connected = edgesState.filter((edge) => (
      String(edge.source_concept_uuid) === normalizedId || String(edge.target_concept_uuid) === normalizedId
    ));
    for (const edge of connected) ydoc.getMap('edges').delete(String(edge.arrow_uuid));
    if (selectedId === normalizedId) setSelectedId(null);
    setSelectedIds((current) => {
      const next = new Set(current);
      next.delete(normalizedId);
      return next;
    });
    setEdgesState((current) => current.filter((edge) => !connected.includes(edge)));
    setMenuState(null);
  });

  const createEntityFromWiki = ({ label }) => {
    let result = null;
    userMutationGuard(() => {
      createdCountRef.current += 1;
      const conceptUuid = `entity-created-${createdCountRef.current}`;
      const edgeUuid = `edge-created-${createdCountRef.current}`;
      const currentEntity = entitiesState.find((entity) => String(entity.concept_uuid) === selectedId);
      const placement = getRelatedNodePlacement({
        x: Number(currentEntity?.position_x ?? 0),
        y: Number(currentEntity?.position_y ?? 0),
      }, {
        flowToScreen: ({ x, y }) => ({ x, y }),
        visibleArea: { left: 0, top: 0, right: 1000, bottom: 650 },
      });
      const entity = {
        concept_uuid: conceptUuid,
        type_name: 'unidentified_flying_concept',
        label,
        position_x: placement.x,
        position_y: placement.y,
        has_wiki: false,
        is_unplaced: true,
      };
      const edge = {
        arrow_uuid: edgeUuid,
        source_concept_uuid: selectedId,
        target_concept_uuid: conceptUuid,
        label_forward: '????',
        label_backward: '',
        type_name: 'generic_arrow',
        flipped_direction: false,
      };
      createEntityAndEdgeTransaction(ydoc, entity, edge, { registerWiki: true });
      store.set(entityAtomFamily(conceptUuid), entity);
      store.set(entityIdsAtom, [...store.get(entityIdsAtom), conceptUuid]);
      store.set(relationshipsAtom, [...store.get(relationshipsAtom), edge]);
      store.set(edgesDataAtom, [...store.get(edgesDataAtom), edge]);
      setEntitiesState((current) => [...current, entity]);
      setEdgesState((current) => [...current, edge]);
      pendingWikiNodeRef.current = conceptUuid;
      setTimeout(() => setTsmOpen(true), 80);
      result = { conceptUuid, edgeUuid };
    });
    return result;
  };

  const selectWikiEntityType = (typeName) => {
    const conceptUuid = pendingWikiNodeRef.current;
    setTsmOpen(false);
    pendingWikiNodeRef.current = null;
    if (conceptUuid && typeName !== 'unidentified_flying_concept') {
      yjs.updateEntityField(conceptUuid, 'type_name', typeName);
    }
  };

  const nodes = entitiesState.map((entity) => ({
    id: String(entity.concept_uuid),
    type: 'concept',
    position: { x: Number(entity.position_x), y: Number(entity.position_y) },
    selected: selectedIds.has(String(entity.concept_uuid)),
    data: { label: entity.label, distance: String(entity.concept_uuid) === selectedId ? 0 : 1 },
  }));
  const requestNodeDeletion = (ids) => {
    if (!confirmDeletes || readSkipDeleteConfirm()) {
      ids.forEach(deleteEntity);
      return;
    }
    setDeleteRequest((current) => current.open ? current : { open: true, ids: [...ids] });
    setDontAskAgain(false);
  };

  const edges = edgesState.map((edge) => ({
    id: String(edge.arrow_uuid),
    source: String(edge.source_concept_uuid),
    target: String(edge.target_concept_uuid),
    selected: edge.selected === true,
    zIndex: 5,
  }));

  return (
    <JotaiProvider store={store}>
      <YjsProvider value={yjs}>
        <div
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', width: 1000, height: 650 }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.target.closest?.('[contenteditable="true"]')) {
              setSelectedId(null);
            }
          }}
        >
          <GraphApiProvider>
            <NodeMeasurementProvider>
              {/* React Flow forwarded key presses from its focusable node and edge
                  wrappers. The canvas root is the graph's focusable element now
                  (a click on a card focuses it), so its key presses bubble here. */}
              <div
                style={{ minWidth: 0, minHeight: 0, height: '100%' }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setSelectedIds(new Set());
                  if (event.key !== 'Delete' && event.key !== 'Backspace') return;
                  // Edges are drawn on the canvas and cannot take focus; the
                  // edge a click selected is the one the key acts on.
                  const selectedEdge = edgesState.find((edge) => edge.selected === true);
                  if (selectedEdge) deleteEdge(selectedEdge.arrow_uuid);
                  else if (selectedIds.size > 0) requestNodeDeletion([...selectedIds]);
                  else if (selectedId) requestNodeDeletion([selectedId]);
                }}
              >
                <GraphCanvas
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  onNodeClick={(event, node) => {
                    clearTimeout(pendingNavigationRef.current);
                    pendingNavigationRef.current = null;
                    if (event.shiftKey) {
                      setSelectedIds((current) => {
                        const next = new Set(current);
                        if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
                        return next;
                      });
                      return;
                    }
                    // Match App's deferred CCN activation so a real double-click can
                    // rename without the preceding click opening the wiki.
                    pendingNavigationRef.current = setTimeout(() => {
                      pendingNavigationRef.current = null;
                      setSelectedId(node.id);
                      setSelectedIds((current) => current.size === 0 ? current : new Set());
                      onNavigate(node.id);
                    }, 250);
                  }}
                  onNodeDoubleClick={(_event, node) => {
                    clearTimeout(pendingNavigationRef.current);
                    pendingNavigationRef.current = null;
                    setSelectedIds(new Set());
                    window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId: node.id } }));
                  }}
                  onNodeContextMenu={(event, node) => {
                    event.preventDefault();
                    setMenuState({ type: 'node', nodeId: node.id, position: { x: event.clientX, y: event.clientY } });
                  }}
                  // Delete and Backspace belong to the onKeyDown above, the one
                  // path that honours the confirmation dialog. The canvas's own
                  // delete flow would remove a selected node's edges before the
                  // dialog is answered, so it is declined here.
                  onBeforeDelete={DECLINE_CANVAS_DELETE}
                  onEdgesChange={(changes) => setEdgesState((current) => applyEdgeChanges(changes, current))}
                  onEdgeContextMenu={(event, edge) => {
                    event.preventDefault();
                    setMenuState({ type: 'edge', edgeId: edge.id, position: { x: event.clientX, y: event.clientY } });
                  }}
                  onPaneClick={() => { setMenuState(null); setSelectedIds(new Set()); }}
                  onPaneContextMenu={(event) => {
                    event.preventDefault();
                    setMenuState({ type: 'canvas', position: { x: event.clientX, y: event.clientY }, flowPosition: { x: 0, y: 0 } });
                  }}
                  onEdgeClick={(_event, selectedEdge) => {
                    setEdgesState((current) => current.map((edge) => ({
                      ...edge,
                      selected: String(edge.arrow_uuid) === String(selectedEdge.id),
                    })));
                  }}
                  fitView
                  background
                />
              </div>
            </NodeMeasurementProvider>
          </GraphApiProvider>
          <GraphContextMenu
            menuState={menuState}
            onClose={() => setMenuState(null)}
            onDeleteNode={(nodeId) => requestNodeDeletion([nodeId])}
            onDeleteEdge={deleteEdge}
            onEditTitle={(nodeId) => {
              window.dispatchEvent(new CustomEvent('graph:rename-node', { detail: { nodeId } }));
              setMenuState(null);
            }}
            selectedCount={selectedIds.size}
            onDeselectAll={() => { setSelectedIds(new Set()); setMenuState(null); }}
          />
          {realTodoDrawer && <TodoDrawer onSelectNode={NOOP} />}
          <TypeSelectorMenu
            open={tsmOpen}
            anchorPosition={{ x: 500, y: 300 }}
            mode="creation"
            currentTypeName="unidentified_flying_concept"
            onSelect={selectWikiEntityType}
          />
          {/* Keep the absolute detail panel inside its own grid column. */}
          <div style={{ position: 'relative' }} data-testid="component-detail-panel" data-node-id={selectedId ?? undefined}>
            {selectedId && realDetailPanel ? (
              <DetailPanel
                nodeId={selectedId}
                nodeTitle={entitiesState.find((entity) => String(entity.concept_uuid) === selectedId)?.label ?? ''}
                nodePosition={nodes.find((node) => node.id === selectedId)?.position ?? { x: 0, y: 0 }}
                viewport={{ x: 0, y: 0, zoom: 1 }}
                graphEdges={edgesState}
                visibleEntityIds={new Set(entitiesState.map((entity) => String(entity.concept_uuid)))}
                onClose={() => setSelectedId(null)}
                onWikiLinkClick={(payload) => {
                  const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : payload;
                  setSelectedId(String(targetId));
                  onNavigate(String(targetId));
                }}
                onCreateEntityFromWiki={createEntityFromWiki}
                onEnsureRelationFromWiki={addEdge}
                onCreateEdge={appendEdge}
              />
            ) : selectedId ? (
              <MarkdownEditor
                entityId={selectedId}
                entities={entitiesState}
                edges={edgesState}
                visibleEntityIds={new Set(entitiesState.map((entity) => String(entity.concept_uuid)))}
                onWikiLinkClick={(payload) => {
                  const targetId = typeof payload === 'object' && payload !== null ? payload.targetId : payload;
                  setSelectedId(String(targetId));
                  onNavigate(String(targetId));
                }}
                onCreateEntityFromWiki={createEntityFromWiki}
                onEnsureRelationFromWiki={addEdge}
                onCreateEdge={appendEdge}
              />
            ) : null}
          </div>
          <DeleteConfirmationDialog
            open={deleteRequest.open}
            count={deleteRequest.ids.length}
            dontAskAgain={dontAskAgain}
            onDontAskAgainChange={setDontAskAgain}
            onCancel={() => setDeleteRequest({ open: false, ids: [] })}
            onConfirm={() => {
              if (dontAskAgain) writeSkipDeleteConfirm(true);
              deleteRequest.ids.forEach(deleteEntity);
              setDeleteRequest({ open: false, ids: [] });
            }}
          />
        </div>
      </YjsProvider>
    </JotaiProvider>
  );
}
