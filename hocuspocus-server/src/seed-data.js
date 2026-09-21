import fs from 'fs';
import path from 'path';
import { v5 as uuidv5 } from 'uuid';
import { markdownHasVisibleText } from './lexical/wiki-serializer.js';

const GENERIC_ARROW_TYPE_NAME = 'generic_arrow';
const UNKNOWN_CONCEPT_TYPE_NAME = 'unidentified_flying_concept';
const SEED_CONCEPT_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const SEED_ARROW_NAMESPACE = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

export const DEFAULT_SEED_FILES = {
  music: 'music-seed-data.json',
  culinary: 'culinary-seed-data.json',
  demand: 'demand-seed-data.json',
};

function normalizeConceptType(typeName) {
  return !typeName || typeName === 'nugget' ? UNKNOWN_CONCEPT_TYPE_NAME : typeName;
}

function normalizeArrowType(typeName) {
  return typeName || GENERIC_ARROW_TYPE_NAME;
}

function toFiniteNumber(value, fallback = 0) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

export function transformSeedData(knowledgeGraph) {
  const rawEntities = Array.isArray(knowledgeGraph?.nuggets)
    ? knowledgeGraph.nuggets
    : Array.isArray(knowledgeGraph?.entities)
      ? knowledgeGraph.entities
      : [];
  const rawEdges = Array.isArray(knowledgeGraph?.relationships)
    ? knowledgeGraph.relationships
    : Array.isArray(knowledgeGraph?.edges)
      ? knowledgeGraph.edges
      : [];

  const oldIdToUuid = new Map();
  for (const entity of rawEntities) {
    oldIdToUuid.set(entity.id, uuidv5(String(entity.id), SEED_CONCEPT_NAMESPACE));
  }

  const wikis = [];
  const entities = rawEntities.map((entity) => {
    const {
      id,
      title,
      type,
      description = '',
      wiki_content,
      position,
      ...domainAttributes
    } = entity;
    const concept_uuid = oldIdToUuid.get(id);
    const hasVisibleWiki = markdownHasVisibleText(wiki_content);

    if (hasVisibleWiki) {
      wikis.push({ concept_uuid, wiki_content });
    }

    return {
      concept_uuid,
      type_name: normalizeConceptType(type),
      label: title ?? '',
      description,
      position_x: toFiniteNumber(position?.x),
      position_y: toFiniteNumber(position?.y),
      has_wiki: hasVisibleWiki,
      is_unplaced: false,
      ...domainAttributes,
    };
  });

  const edges = rawEdges.flatMap((edge) => {
    const sourceId = edge.source_id ?? edge.source;
    const targetId = edge.target_id ?? edge.target;
    const sourceConceptUuid = oldIdToUuid.get(sourceId);
    const targetConceptUuid = oldIdToUuid.get(targetId);

    if (!sourceConceptUuid || !targetConceptUuid) {
      console.warn(
        `[SEED] Skipping edge ${edge.id} because source ${sourceId} or target ${targetId} is missing from the seed graph`,
      );
      return [];
    }

    return [{
      arrow_uuid: uuidv5(String(edge.id), SEED_ARROW_NAMESPACE),
      type_name: normalizeArrowType(edge.type),
      source_concept_uuid: sourceConceptUuid,
      target_concept_uuid: targetConceptUuid,
      label_forward: edge.label_forward ?? '',
      label_backward: edge.label_backward ?? '',
      flipped_direction: false,
      description: edge.description ?? '',
      ...(edge.code == null ? {} : { code: edge.code }),
    }];
  });

  return { entities, edges, wikis, oldIdToUuid };
}

export function loadAllSeedData(seedDirectory, seedFiles) {
  const result = new Map();

  for (const [schemaName, filename] of Object.entries(seedFiles)) {
    const seedPath = path.join(seedDirectory, filename);
    if (!fs.existsSync(seedPath)) {
      console.warn(`[SEED] Seed data file not found for schema "${schemaName}": ${seedPath}`);
      continue;
    }

    try {
      const transformed = transformSeedData(JSON.parse(fs.readFileSync(seedPath, 'utf8')));
      result.set(schemaName, transformed);
      console.log(
        `[SEED] Loaded schema "${schemaName}": ${transformed.entities.length} entities, ${transformed.edges.length} edges, ${transformed.wikis.length} wikis`,
      );
    } catch (error) {
      console.error(`[SEED] Error loading seed data for schema "${schemaName}":`, error);
    }
  }

  return result;
}
