import * as Y from 'yjs';
import { markdownToYDoc, yDocToMarkdown } from '../lexical/wiki-serializer.js';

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
 * Fetch wiki content for a single concept from the backend.
 *
 * @param {string} teamSlug
 * @param {string} conceptUuid
 * @returns {Promise<string>} The wiki_content, or empty string if not found.
 */
async function fetchWikiContent(teamSlug, conceptUuid) {
  const url = `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/concepts/${encodeURIComponent(conceptUuid)}/wiki`;

  let response;
  try {
    response = await fetch(url);
  } catch {
    return '';
  }

  if (!response.ok) {
    return '';
  }

  try {
    const payload = await response.json();
    return typeof payload?.wiki_content === 'string' ? payload.wiki_content : '';
  } catch {
    return '';
  }
}

/**
 * Fetch wiki content for multiple concepts in parallel.
 *
 * @param {string} teamSlug
 * @param {string[]} conceptUuids
 * @returns {Promise<Array<{concept_uuid: string, wiki_content: string}>>}
 *   Only entries with non-empty wiki_content are returned.
 */
async function fetchAllWikiContent(teamSlug, conceptUuids) {
  if (!conceptUuids || conceptUuids.length === 0) {
    return [];
  }

  const results = await Promise.allSettled(
    conceptUuids.map(async (uuid) => {
      const content = await fetchWikiContent(teamSlug, uuid);
      return { concept_uuid: uuid, wiki_content: content };
    }),
  );

  return results
    .filter((r) => r.status === 'fulfilled' && r.value.wiki_content)
    .map((r) => r.value);
}

/**
 * Hydrate Y.XmlElement wiki roots from backend wiki content.
 *
 * For each concept with non-empty wiki content, imports the markdown into
 * the Y.Doc using the headless Lexical serializer and registers the entity
 * in the wikisMap.
 *
 * @param {Y.Doc} document     The Hocuspocus shared Y.Doc
 * @param {string} teamSlug
 * @param {Array<{concept_uuid: string}>} concepts
 */
async function hydrateWikiRoots(document, teamSlug, concepts) {
  const conceptUuids = concepts.map((c) => String(c.concept_uuid));
  const wikis = await fetchAllWikiContent(teamSlug, conceptUuids);

  if (wikis.length === 0) {
    return;
  }

  const wikisMap = document.getMap('wikis');

  document.transact(() => {
    for (const { concept_uuid, wiki_content } of wikis) {
      const rootName = `wiki-root-${concept_uuid}`;

      try {
        markdownToYDoc(wiki_content, document, rootName);
        wikisMap.set(concept_uuid, 'registered');
      } catch (error) {
        console.error(
          `[TypeDB Sync] Failed to hydrate wiki for ${concept_uuid}: ${error.message}`,
        );
      }
    }
  });

  console.log(
    `[TypeDB Sync] Hydrated ${wikis.length} wiki roots for team "${teamSlug}"`,
  );
}

/**
 * Serialize all wiki roots in the Y.Doc to markdown and persist to the backend.
 *
 * Scans the wikisMap for registered entities, reads each Y.XmlElement,
 * converts to markdown, and bulk-persists non-empty results.
 *
 * @param {Y.Doc} document     The Hocuspocus shared Y.Doc
 * @param {string} teamSlug
 */
async function serializeAndPersistWikiRoots(document, teamSlug) {
  const wikisMap = document.getMap('wikis');

  if (wikisMap.size === 0) {
    return;
  }

  const wikis = [];

  for (const [entityId] of wikisMap.entries()) {
    const rootName = `wiki-root-${entityId}`;

    try {
      const markdown = yDocToMarkdown(document, rootName);

      // Only persist non-empty wiki content
      if (markdown) {
        wikis.push({ concept_uuid: entityId, wiki_content: markdown });
      }
    } catch (error) {
      console.error(
        `[TypeDB Sync] Failed to serialize wiki for ${entityId}: ${error.message}`,
      );
    }
  }

  if (wikis.length === 0) {
    return;
  }

  try {
    await persistWikiToBackend(teamSlug, wikis);
    console.log(
      `[TypeDB Sync] Persisted ${wikis.length} wiki entries for team "${teamSlug}"`,
    );
  } catch (error) {
    console.error(
      `[TypeDB Sync] Failed to persist wiki content for "${teamSlug}": ${error.message}`,
    );
  }
}

/**
 * Persist wiki content to the backend via the bulk API.
 * @param {string} teamSlug
 * @param {Array<{concept_uuid: string, wiki_content: string}>} wikis
 */
export async function persistWikiToBackend(teamSlug, wikis) {
  if (!wikis || wikis.length === 0) {
    return;
  }

  const url = `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/wiki/bulk`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wikis }),
    });
  } catch (error) {
    throw new Error(`Could not persist wiki content for ${teamSlug}: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Failed to persist wiki content for ${teamSlug}: ${response.status} ${response.statusText} ${errorText}`.trim(),
    );
  }

  return response;
}

/**
 * Create the TypeDB sync extension for Hocuspocus.
 *
 * @param {Object} [options]
 * @param {(documentName: string, teamSlug: string) => Promise<void>} [options.onAfterStore]
 *   Optional callback invoked after a successful graph store. Used by
 *   index.js to persist seed wiki content after the first store cycle.
 */
export function createTypeDBSyncExtension(options = {}) {
  const { onAfterStore } = options;

  return {
    /**
     * On initial document load: fetch structured data from TypeDB backend.
     * If no data exists (empty graph), seeding is handled by src/index.js.
     * After loading the graph, hydrate Y.XmlElement wiki roots from backend
     * wiki content so collaborative editors have content immediately.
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

          // Hydrate wiki roots from backend wiki content.
          // This runs in the background so it doesn't block the document load.
          hydrateWikiRoots(document, teamSlug, graph.concepts).catch((error) => {
            console.error(
              `[TypeDB Sync] Wiki hydration failed for team "${teamSlug}": ${error.message}`,
            );
          });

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
     * After a successful store, fires onAfterStore for wiki seed persistence,
     * then serializes all wiki roots and bulk-persists to the backend.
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

        if (typeof onAfterStore === 'function') {
          try {
            await onAfterStore(documentName, teamSlug);
          } catch (afterStoreError) {
            console.error(`[TypeDB Sync] onAfterStore callback error for "${teamSlug}": ${afterStoreError.message}`);
          }
        }

        // Serialize and persist all wiki roots that have content.
        try {
          await serializeAndPersistWikiRoots(document, teamSlug);
        } catch (wikiError) {
          console.error(
            `[TypeDB Sync] Wiki serialization failed for "${teamSlug}": ${wikiError.message}`,
          );
        }
      } catch (error) {
        console.error(`[TypeDB Sync] Error persisting graph for team "${teamSlug}": ${error.message}`);
      }
    },
  };
}
