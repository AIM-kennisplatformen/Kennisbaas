const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

function buildGraphUrl(teamSlug) {
  return `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/graph`;
}

function toPlainObject(value) {
  if (value && typeof value.toJSON === 'function') {
    return value.toJSON();
  }

  if (value instanceof Map) {
    return Object.fromEntries(value.entries());
  }

  if (value && typeof value === 'object') {
    return { ...value };
  }

  return {};
}

/**
 * Extract team slug from Hocuspocus document name.
 * Document names follow the pattern "team-{slug}".
 */
export function getTeamSlug(documentName) {
  if (!documentName) {
    return 'default';
  }

  if (documentName.startsWith('team-')) {
    return documentName.slice(5) || 'default';
  }

  return documentName;
}

export function graphHasData(graph) {
  return Boolean(graph)
    && ((graph.concepts?.length || 0) > 0 || (graph.arrows?.length || 0) > 0);
}

/**
 * Populate a Y.Doc from structured graph data (from backend API).
 * Uses schema-aligned field names throughout.
 */
export function populateYDocFromGraph(document, concepts = [], arrows = []) {
  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');

  document.transact(() => {
    entitiesMap.forEach((_, key) => entitiesMap.delete(key));
    while (entityIdsArray.length > 0) {
      entityIdsArray.delete(0, 1);
    }
    edgesMap.forEach((_, key) => edgesMap.delete(key));

    for (const concept of concepts) {
      const uuid = String(concept.concept_uuid);
      entitiesMap.set(uuid, concept);
      entityIdsArray.push([uuid]);
    }

    for (const arrow of arrows) {
      const uuid = String(arrow.arrow_uuid);
      edgesMap.set(uuid, arrow);
    }
  });
}

/**
 * Extract structured graph data from a Y.Doc (for backend API).
 * Returns { concepts: [...], arrows: [...] } using schema-aligned field names.
 */
export function extractGraphFromYDoc(document) {
  const entitiesMap = document.getMap('entities');
  const entityIdsArray = document.getArray('entityIds');
  const edgesMap = document.getMap('edges');

  const concepts = [];
  const seenConceptIds = new Set();

  for (const entityId of entityIdsArray.toArray()) {
    const key = String(entityId);
    const value = entitiesMap.get(key);

    if (!value) {
      continue;
    }

    const concept = toPlainObject(value);
    if (!concept.concept_uuid) {
      concept.concept_uuid = key;
    }

    concepts.push(concept);
    seenConceptIds.add(key);
  }

  entitiesMap.forEach((value, key) => {
    if (seenConceptIds.has(key)) {
      return;
    }

    const concept = toPlainObject(value);
    if (!concept.concept_uuid) {
      concept.concept_uuid = key;
    }

    concepts.push(concept);
  });

  const arrows = [];
  edgesMap.forEach((value, key) => {
    const arrow = toPlainObject(value);
    if (!arrow.arrow_uuid) {
      arrow.arrow_uuid = key;
    }

    arrows.push(arrow);
  });

  return { concepts, arrows };
}

export async function fetchGraphFromBackend(teamSlug) {
  let response;

  try {
    response = await fetch(buildGraphUrl(teamSlug));
  } catch (error) {
    throw new Error(`Could not reach backend for team ${teamSlug}: ${error.message}`);
  }

  if (response.status === 404) {
    return { concepts: [], arrows: [] };
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Backend could not provide graph for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  const payload = await response.json().catch(() => ({}));
  return {
    concepts: Array.isArray(payload?.concepts) ? payload.concepts : [],
    arrows: Array.isArray(payload?.arrows) ? payload.arrows : [],
  };
}

export async function persistGraphToBackend(teamSlug, graph) {
  const concepts = Array.isArray(graph?.concepts) ? graph.concepts : [];
  const arrows = Array.isArray(graph?.arrows) ? graph.arrows : [];

  let response;

  try {
    response = await fetch(buildGraphUrl(teamSlug), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ concepts, arrows }),
    });
  } catch (error) {
    throw new Error(`Could not persist graph for ${teamSlug}: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Failed to persist graph for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  return response;
}

/**
 * Create the TypeDB sync extension for Hocuspocus.
 */
export function createTypeDBSyncExtension() {
  return {
    /**
     * On initial document load: fetch structured data from TypeDB backend.
     * If no data exists (empty graph), seeding is handled by src/index.js.
     */
    async onLoadDocument({ document, documentName }) {
      const teamSlug = getTeamSlug(documentName);

      try {
        const graph = await fetchGraphFromBackend(teamSlug);

        if (graphHasData(graph)) {
          console.log(
            `[TypeDB Sync] Loaded ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for team "${teamSlug}"`,
          );
          populateYDocFromGraph(document, graph.concepts, graph.arrows);
          return;
        }

        console.log(`[TypeDB Sync] No structured graph found for team "${teamSlug}"; seed fallback remains enabled`);
      } catch (error) {
        console.error(`[TypeDB Sync] Failed to load graph for team "${teamSlug}": ${error.message}`);
      }
    },

    /**
     * On store (debounced): full graph reconciliation to TypeDB.
     * Extracts the complete graph from Y.Doc and upserts everything.
     */
    async onStoreDocument({ document, documentName }) {
      const teamSlug = getTeamSlug(documentName);

      try {
        const graph = extractGraphFromYDoc(document);
        console.log(
          `[TypeDB Sync] Persisting ${graph.concepts.length} concepts and ${graph.arrows.length} arrows for team "${teamSlug}"`,
        );

        await persistGraphToBackend(teamSlug, graph);
        console.log(`[TypeDB Sync] Successfully persisted graph for team "${teamSlug}"`);
      } catch (error) {
        console.error(`[TypeDB Sync] Error persisting graph for team "${teamSlug}": ${error.message}`);
      }
    },
  };
}
