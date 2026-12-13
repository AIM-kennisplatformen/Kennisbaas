import { decodeFragmentWiki } from './graphFragmentWiki';

function fail(message) {
  throw new Error(message);
}

/**
 * Adapt the server's normalized `.kb.yaml` graph (`{concepts, arrows}` with
 * file-local IDs) to the clipboard payload the strict paste planner takes.
 *
 * The server owns YAML decoding and destination validation; this only maps
 * record shapes and turns each wiki's portable Markdown into editor state with
 * links keyed by file-local IDs. File coordinates become offsets from the
 * top-left of the placed concepts, so the planner can translate the whole
 * fragment to an anchor without changing relative positions. Unplaced concepts
 * keep their stored coordinates (or the origin when the file has none).
 *
 * @param {{concepts: object[], arrows: object[]}} graph
 */
export function payloadFromPortableGraph(graph) {
  const portableConcepts = graph?.concepts;
  const portableArrows = graph?.arrows;
  if (!Array.isArray(portableConcepts) || !Array.isArray(portableArrows)) fail('The import preview is incomplete.');
  const byId = new Map(portableConcepts.map((concept) => [concept.id, concept]));
  if (byId.size !== portableConcepts.length) fail('The import preview contains duplicate concept IDs.');

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { position, unplaced } of portableConcepts) {
    if (unplaced || !position) continue;
    minX = Math.min(minX, position.x); minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x); maxY = Math.max(maxY, position.y);
  }
  if (minX === Infinity) {
    minX = 0; minY = 0; maxX = 0; maxY = 0;
  }
  const width = maxX - minX + 160;
  const height = maxY - minY + 80;
  if (!Number.isFinite(width) || !Number.isFinite(height)) fail('The file has positions too far apart to place on the canvas.');

  const concepts = portableConcepts.map((concept) => {
    let wiki = null;
    if (typeof concept.wiki === 'string' && concept.wiki !== '') {
      try {
        wiki = decodeFragmentWiki(concept.wiki, byId);
      } catch (error) {
        fail(`Concept "${concept.id}" wiki: ${error.message}`);
      }
    }
    return {
      id: concept.id,
      type_name: concept.type,
      label: concept.label,
      description: concept.description,
      x: concept.position ? concept.position.x - (concept.unplaced ? 0 : minX) : 0,
      y: concept.position ? concept.position.y - (concept.unplaced ? 0 : minY) : 0,
      is_unplaced: concept.unplaced === true,
      attributes: concept.attributes,
      has_wiki: wiki !== null,
      wiki,
    };
  });
  const relations = portableArrows.map((arrow) => {
    if (!byId.has(arrow.source) || !byId.has(arrow.target) || arrow.source === arrow.target) {
      fail(`The import preview has an incomplete arrow (${arrow.id}).`);
    }
    return {
      id: arrow.id,
      type_name: arrow.type,
      source: arrow.source,
      target: arrow.target,
      label_forward: arrow.label_forward,
      label_backward: arrow.label_backward,
      description: arrow.description,
      flipped_direction: arrow.flipped_direction,
      attributes: arrow.attributes,
    };
  });

  // The backend checks the portable limits. Clipboard text/geometry caps do not apply to a file.
  return { size: { width, height }, concepts, relations };
}
