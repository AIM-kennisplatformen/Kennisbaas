#!/usr/bin/env node
/**
 * Convert the DEMAND TypeQL knowledge graph into the seed-JSON format that
 * Hocuspocus' loadAllSeedData expects.
 *
 * Reads:
 *   TESTDATA/DEMAND_KG_v1.0_FINAL.tql
 * Writes:
 *   knowledge-graph/demand-seed-data.json
 *
 * Only the essentials requested by the plan are preserved:
 *   - problem / solution entities
 *   - p-s-link, s-p-link, p-p-link, s-s-link relations
 *
 * TQL constructs other than these (the abstract link relation, schema-only
 * definitions, comments, etc.) are ignored.
 *
 * Usage:
 *   node scripts/tql-to-demand-seed.mjs
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const repoRoot = path.resolve(__dirname, '..');
const inputPath = path.join(repoRoot, 'TESTDATA', 'DEMAND_KG_v1.0_FINAL.tql');
const outputPath = path.join(repoRoot, 'knowledge-graph', 'demand-seed-data.json');

/**
 * Multi-valued attributes in the TQL schema.  Values encountered more than
 * once on the same entity get joined with these separators in the seed JSON;
 * the frontend splits them back into arrays when rendering.
 */
const MULTI_VALUE_JOIN = {
  domain: ',',
  'url-primary': '\n',
  'url-source': '\n',
  'solution-kind': ',',
};

/**
 * Attribute keys as they appear in the TQL source.  Anything else is dropped.
 * The keys are also remapped to snake_case for the seed JSON so they match
 * the TypeBridge attribute names declared in backend/app/models/demand_domain.py.
 */
const ATTRIBUTE_NAME_MAP = {
  name: 'name', // handled specially: becomes the entity title
  story: 'story',
  'url-primary': 'url_primary',
  'url-source': 'url_source',
  notes: 'notes',
  domain: 'domains',
  'solution-kind': 'solution_kind',
};

const LINK_TYPE_MAP = {
  'p-s-link': { type_name: 'problem_solution_arrow', problem_is_source: true },
  's-p-link': { type_name: 'problem_solution_arrow', problem_is_source: false },
  'p-p-link': { type_name: 'peer_arrow', peer_kind: 'problem' },
  's-s-link': { type_name: 'peer_arrow', peer_kind: 'solution' },
};

const ATTRIBUTE_REGEX = /has\s+([a-z-]+)\s+"((?:[^"\\]|\\.)*)"/g;
const CONCEPT_REGEX = /^\$([A-Za-z0-9_]+)\s+isa\s+(problem|solution)\s*,\s*(.*?);\s*$/s;
const LINK_REGEX =
  /^\(\s*origin:\s*\$([A-Za-z0-9_]+)\s*,\s*destination:\s*\$([A-Za-z0-9_]+)\s*\)\s+isa\s+([a-z-]+)\s*(?:,\s*(.*?))?;\s*$/s;

function extractAttributes(rest) {
  const attrs = {};
  let match;
  ATTRIBUTE_REGEX.lastIndex = 0;
  while ((match = ATTRIBUTE_REGEX.exec(rest)) !== null) {
    const rawKey = match[1];
    const rawValue = match[2].replace(/\\"/g, '"');
    if (!(rawKey in ATTRIBUTE_NAME_MAP)) continue;

    if (rawKey === 'name') {
      attrs.__title = rawValue;
      continue;
    }

    const jsonKey = ATTRIBUTE_NAME_MAP[rawKey];
    const joiner = MULTI_VALUE_JOIN[rawKey];
    if (joiner != null) {
      const existing = attrs[jsonKey];
      attrs[jsonKey] = existing ? `${existing}${joiner}${rawValue}` : rawValue;
    } else {
      attrs[jsonKey] = rawValue;
    }
  }
  return attrs;
}

/**
 * Yield complete TypeQL statements delimited by ';'.
 *
 * The TQL file contains three kinds of top-level content separated by
 * blank lines: `define` (schema), `insert` (data), and raw comments.  The
 * `define` and `insert` keywords themselves are not terminated by ';' and
 * would otherwise get glued onto the first following statement, so we
 * strip them from any buffered content before yielding.
 */
function* iterStatements(source) {
  let buffer = '';
  for (const line of source.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) continue;
    if (trimmed === 'define' || trimmed === 'insert') continue;

    buffer = buffer ? `${buffer} ${trimmed}` : trimmed;
    if (trimmed.endsWith(';')) {
      const cleaned = buffer
        .replace(/^\s*(?:define|insert)\s+/i, '')
        .trim();
      if (cleaned) {
        yield cleaned;
      }
      buffer = '';
    }
  }
}

/**
 * Infer whether an undefined variable used in a link slot is a problem or a
 * solution based on the link kind it appears in.
 *
 *   p-s-link: origin=problem  destination=solution
 *   s-p-link: origin=solution destination=problem
 *   p-p-link: both problem
 *   s-s-link: both solution
 */
function inferTypeForSlot(linkType, slot) {
  switch (linkType) {
    case 'p-s-link':
      return slot === 'origin' ? 'problem' : 'solution';
    case 's-p-link':
      return slot === 'origin' ? 'solution' : 'problem';
    case 'p-p-link':
      return 'problem';
    case 's-s-link':
      return 'solution';
    default:
      return null;
  }
}

function parse(source) {
  const variableToId = new Map();
  const entities = [];
  const edges = [];
  let nextEntityId = 1;
  let nextEdgeId = 1;
  let skippedLinks = 0;
  let autoStubCount = 0;

  // First pass: extract every fully defined concept.
  const linkStatements = [];
  for (const statement of iterStatements(source)) {
    const conceptMatch = statement.match(CONCEPT_REGEX);
    if (conceptMatch) {
      const [, varName, type, rest] = conceptMatch;
      const attrs = extractAttributes(rest);
      const title = attrs.__title ?? varName;
      delete attrs.__title;

      const id = nextEntityId++;
      variableToId.set(varName, id);

      entities.push({
        id,
        type,
        title,
        description: attrs.story ?? '',
        position: { x: 0, y: 0 },
        ...attrs,
      });
      continue;
    }

    const linkMatch = statement.match(LINK_REGEX);
    if (linkMatch) {
      linkStatements.push(linkMatch);
    }
  }

  // Second pass: resolve link endpoints, auto-creating stub entities for
  // variable names that never got an `isa problem|solution` definition.
  const ensureStub = (varName, type) => {
    const existing = variableToId.get(varName);
    if (existing != null) return existing;
    const id = nextEntityId++;
    variableToId.set(varName, id);
    autoStubCount++;
    entities.push({
      id,
      type,
      title: varName,
      description: 'Auto-generated stub — not explicitly defined in the TQL source.',
      story: '',
      domains: '',
      notes: `Auto-generated stub — not explicitly defined in the TQL source.`,
      position: { x: 0, y: 0 },
    });
    return id;
  };

  for (const linkMatch of linkStatements) {
    const [, sourceVar, targetVar, linkType, rest = ''] = linkMatch;
    const linkInfo = LINK_TYPE_MAP[linkType];
    if (!linkInfo) {
      skippedLinks++;
      continue;
    }

    const sourceType = inferTypeForSlot(linkType, 'origin');
    const targetType = inferTypeForSlot(linkType, 'destination');
    const sourceId = ensureStub(sourceVar, sourceType);
    const targetId = ensureStub(targetVar, targetType);

    const attrs = rest ? extractAttributes(rest) : {};
    const id = nextEdgeId++;

    const edge = {
      id,
      source_id: sourceId,
      target_id: targetId,
      type_name: linkInfo.type_name,
      label_forward: attrs.__title ?? '',
      label_backward: '',
      description: attrs.notes ?? '',
    };
    if ('problem_is_source' in linkInfo) {
      edge.problem_is_source = linkInfo.problem_is_source;
    }
    if ('peer_kind' in linkInfo) {
      edge.peer_kind = linkInfo.peer_kind;
    }

    edges.push(edge);
  }

  return { entities, edges, skippedLinks, autoStubCount };
}

function main() {
  if (!fs.existsSync(inputPath)) {
    console.error(`[tql-to-demand-seed] Source file not found: ${inputPath}`);
    process.exit(1);
  }

  const source = fs.readFileSync(inputPath, 'utf-8');
  const { entities, edges, skippedLinks, autoStubCount } = parse(source);

  const stats = {
    total_entities: entities.length,
    problems: entities.filter((e) => e.type === 'problem').length,
    solutions: entities.filter((e) => e.type === 'solution').length,
    auto_created_stubs: autoStubCount,
    total_edges: edges.length,
    problem_solution_arrows: edges.filter((e) => e.type_name === 'problem_solution_arrow').length,
    peer_arrows: edges.filter((e) => e.type_name === 'peer_arrow').length,
    skipped_links: skippedLinks,
  };

  fs.writeFileSync(outputPath, `${JSON.stringify({ entities, edges }, null, 2)}\n`, 'utf-8');

  console.log(`[tql-to-demand-seed] Wrote ${outputPath}`);
  console.log('[tql-to-demand-seed] Stats:', stats);
}

main();
