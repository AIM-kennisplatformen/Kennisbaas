/**
 * Data access for the public site (#109).
 *
 * The public routes are the only ones an anonymous visitor may read, and they
 * are read without any credential at all: never through authedFetch, which
 * would attach a logged-in visitor's token and let a 401 elsewhere log them
 * out while they are only browsing.
 */

import { BACKEND_URL } from '../utils/apiClient';

const DOMAIN_PARAM = 'domain';

/**
 * Build a public API path, carrying the visitor's domain pick as the server
 * expects it. URLSearchParams escapes each value, so a domain containing an
 * ampersand cannot inject a second parameter.
 *
 * @param {string} path - path under /public, beginning with '/'.
 * @param {string[]} chosenDomains
 */
export function buildPublicPath(path, chosenDomains = []) {
  const params = new URLSearchParams();
  for (const domain of chosenDomains) {
    params.append(DOMAIN_PARAM, domain);
  }
  const query = params.toString();
  return `/public${path}${query ? `?${query}` : ''}`;
}

/**
 * The domains the visitor picked, read from the URL so the view is shareable
 * and survives back/forward. An absent pick is an empty pick, never "all":
 * the server treats those differently on purpose.
 *
 * @param {URLSearchParams} searchParams
 * @returns {string[]}
 */
export function parseChosenDomains(searchParams) {
  const seen = new Set();
  const chosen = [];
  for (const raw of searchParams.getAll(DOMAIN_PARAM)) {
    const value = String(raw).trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    chosen.push(value);
  }
  return chosen;
}

/**
 * The query string that re-enters this pick.
 *
 * @param {string[]} chosenDomains
 */
export function serializeChosenDomains(chosenDomains = []) {
  const params = new URLSearchParams();
  for (const domain of chosenDomains) {
    params.append(DOMAIN_PARAM, domain);
  }
  return params.toString();
}

async function publicJson(path, chosenDomains, { signal } = {}) {
  const response = await fetch(`${BACKEND_URL}${buildPublicPath(path, chosenDomains)}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    const error = new Error(`Public request failed with ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function fetchPublicDomains(slug, options) {
  return publicJson(`/knowledgebases/${encodeURIComponent(slug)}/domains`, [], options);
}

export function fetchPublicGraph(slug, chosenDomains, options) {
  return publicJson(`/knowledgebases/${encodeURIComponent(slug)}/graph`, chosenDomains, options);
}

export function fetchPublicWiki(slug, conceptUuid, chosenDomains, options) {
  return publicJson(
    `/knowledgebases/${encodeURIComponent(slug)}/concepts/${encodeURIComponent(conceptUuid)}/wiki`,
    chosenDomains,
    options,
  );
}

/**
 * Turn a public graph payload into React Flow's shape.
 *
 * Every node is built undraggable and unconnectable: the public view is a
 * reader, and the absence of those affordances is the point (#109) rather than
 * a disabled state a visitor could be tempted to work around.
 *
 * @param {{concepts?: object[], arrows?: object[]}|null} graph
 */
export function toFlowGraph(graph) {
  const concepts = graph?.concepts ?? [];
  const arrows = graph?.arrows ?? [];

  const nodes = concepts.map((concept) => ({
    id: String(concept.concept_uuid),
    type: 'publicConcept',
    position: {
      x: Number(concept.position_x ?? 0) || 0,
      y: Number(concept.position_y ?? 0) || 0,
    },
    draggable: false,
    connectable: false,
    data: {
      conceptUuid: String(concept.concept_uuid),
      label: concept.label ?? '',
      typeName: concept.type_name ?? '',
    },
  }));

  const known = new Set(nodes.map((node) => node.id));
  const edges = arrows
    .filter((arrow) => (
      known.has(String(arrow.source_concept_uuid))
      && known.has(String(arrow.target_concept_uuid))
    ))
    .map((arrow) => ({
      id: String(arrow.arrow_uuid),
      source: String(arrow.source_concept_uuid),
      target: String(arrow.target_concept_uuid),
      label: arrow.label_forward || '',
      focusable: false,
    }));

  return { nodes, edges };
}
