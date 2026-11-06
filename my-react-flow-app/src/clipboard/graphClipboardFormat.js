/**
 * Graph clipboard payload: build, serialize, extract and validate.
 *
 * A payload is a snapshot of concepts, the relations between them and their
 * wikis. It travels in `text/html` (inside a data attribute) so it crosses
 * tabs, browsers and knowledgebases, and `text/plain` carries the titles.
 * Whatever comes back from the clipboard is untrusted: it is decoded and
 * validated here before anything else looks at it.
 *
 * Pure module: no DOM, no Y.js, no Lexical runtime.
 */

import { EDITOR_NODE_TYPES } from '../lexical/editorNodes';
import { normalizeExternalUrl } from '../utils/urlUtils';

export const CLIPBOARD_KIND = 'kennisbaas.graph-fragment';
export const CLIPBOARD_VERSION = 1;
export const CLIPBOARD_HTML_ATTRIBUTE = 'data-kennisbaas-clipboard';
const ENCODING_PREFIX = 'v1.';

export const CLIPBOARD_LIMITS = Object.freeze({
  /** Characters of the encoded attribute value, checked before decoding. */
  maxEncodedLength: 32 * 1024 * 1024,
  /** Concepts plus relations; the same cap as a whole knowledgebase. */
  maxRecords: 10_000,
  maxStringLength: 64 * 1024,
  maxIdLength: 128,
  /** Serialized JSON characters of one concept's wiki. */
  maxWikiLength: 4 * 1024 * 1024,
  maxWikiDepth: 100,
  /** Flow coordinates (relative positions and fragment size) stay within this. */
  maxCoordinate: 1_000_000,
});

// Mirrors normalizeEntityRecord's default for records without a type.
const UNIDENTIFIED_CONCEPT_TYPE = 'unidentified_flying_concept';
const ARROW_BASE_FIELDS = new Set(['label_forward', 'label_backward', 'description', 'flipped_direction']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function findConceptType(schema, typeName) {
  return schema?.concept_types?.find((type) => type.type_name === typeName) ?? null;
}

function findArrowType(schema, typeName) {
  return schema?.arrow_types?.find((type) => type.type_name === typeName) ?? null;
}

function cloneValue(value) {
  return Array.isArray(value) ? value.slice() : value;
}

/**
 * Visit every node of a serialized Lexical editor state, depth first.
 * @param {object} state SerializedEditorState
 * @param {(node: object) => void} visit
 */
export function forEachSerializedNode(state, visit) {
  const stack = state?.root ? [state.root] : [];
  while (stack.length > 0) {
    const node = stack.pop();
    visit(node);
    if (Array.isArray(node.children)) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) stack.push(node.children[index]);
    }
  }
}

/**
 * The editor's own link resolution (WikiLinkColorPlugin): an existing
 * `targetId` wins, otherwise the first concept whose title matches
 * case-insensitively, in `entityIds` order.
 *
 * @param {Iterable<object>} entities entity records in entityIds order
 * @returns {(targetId: string|null, target: string|null) => string|null}
 */
export function createLinkTargetResolver(entities) {
  const ids = new Set();
  const byTitle = new Map();
  for (const entity of entities) {
    if (!entity || entity.concept_uuid == null) continue;
    const id = String(entity.concept_uuid);
    ids.add(id);
    const title = typeof entity.label === 'string' ? entity.label.toLowerCase() : '';
    if (title && !byTitle.has(title)) byTitle.set(title, id);
  }
  return (targetId, target) => {
    if (targetId != null && ids.has(String(targetId))) return String(targetId);
    if (typeof target === 'string' && target) return byTitle.get(target.toLowerCase()) ?? null;
    return null;
  };
}

/**
 * A relation in payload form: only the fields its schema declares.
 * @param {object} edge edge record from the Y.js `edges` map
 * @param {object} schema source knowledgebase schema
 */
export function toPayloadRelation(edge, schema) {
  const attributes = {};
  for (const { name } of findArrowType(schema, edge.type_name)?.attributes ?? []) {
    if (ARROW_BASE_FIELDS.has(name)) continue;
    if (edge[name] !== undefined && edge[name] !== null) attributes[name] = cloneValue(edge[name]);
  }
  return {
    id: String(edge.arrow_uuid),
    source: String(edge.source_concept_uuid ?? ''),
    target: String(edge.target_concept_uuid ?? ''),
    type_name: String(edge.type_name ?? ''),
    label_forward: String(edge.label_forward ?? ''),
    label_backward: String(edge.label_backward ?? ''),
    flipped_direction: edge.flipped_direction === true,
    description: String(edge.description ?? ''),
    attributes,
  };
}

/**
 * Flow-space bounding box of measured nodes.
 * @param {Array<{position: {x:number,y:number}, size: {width:number,height:number}}>} items
 * @returns {{x:number, y:number, width:number, height:number}}
 */
export function computeFragmentBounds(items) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { position, size } of items) {
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + size.width);
    maxY = Math.max(maxY, position.y + size.height);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Build a payload from live records. Only fields the source schema declares
 * are copied; server fields (`created_at`, `updated_at`, `iid`, `has_wiki`
 * projections, `wiki_content`) and anything undeclared never leave the doc.
 *
 * @param {object} input
 * @param {string} input.id random id of this clipboard write
 * @param {{kbSlug: string, schemaName: string}} input.source
 * @param {object} input.schema the source knowledgebase schema
 * @param {Array<{record: object, position: {x:number,y:number}, size: {width:number,height:number}, wiki: object|null}>} input.concepts
 * @param {object[]} input.relations edge records; only those with both ends in the set are kept
 * @param {(targetId: string|null, target: string|null) => string|null} input.resolveLinkTarget
 */
export function buildClipboardPayload({ id, source, schema, concepts, relations, resolveLinkTarget }) {
  const bounds = computeFragmentBounds(concepts);
  const minX = bounds.x;
  const minY = bounds.y;

  const conceptIds = new Set(concepts.map(({ record }) => String(record.concept_uuid)));
  const payloadConcepts = concepts.map(({ record, position, wiki }) => {
    const attributes = {};
    for (const { name } of findConceptType(schema, record.type_name)?.attributes ?? []) {
      if (record[name] !== undefined && record[name] !== null) attributes[name] = cloneValue(record[name]);
    }
    let copiedWiki = null;
    if (wiki) {
      copiedWiki = structuredClone(wiki);
      forEachSerializedNode(copiedWiki, (node) => {
        if (node.type === 'wiki-link') node.targetId = resolveLinkTarget(node.targetId ?? null, node.target ?? null);
      });
    }
    return {
      id: String(record.concept_uuid),
      type_name: String(record.type_name || UNIDENTIFIED_CONCEPT_TYPE),
      label: String(record.label ?? ''),
      description: String(record.description ?? ''),
      x: position.x - minX,
      y: position.y - minY,
      has_wiki: record.has_wiki === true,
      attributes,
      wiki: copiedWiki,
    };
  });

  const payloadRelations = relations
    .filter((edge) => conceptIds.has(String(edge.source_concept_uuid ?? ''))
      && conceptIds.has(String(edge.target_concept_uuid ?? '')))
    .map((edge) => toPayloadRelation(edge, schema));

  return {
    kind: CLIPBOARD_KIND,
    version: CLIPBOARD_VERSION,
    id: String(id),
    source: { kbSlug: String(source?.kbSlug ?? ''), schemaName: String(source?.schemaName ?? '') },
    size: { width: bounds.width, height: bounds.height },
    concepts: payloadConcepts,
    relations: payloadRelations,
  };
}

// --- Encoding ---------------------------------------------------------------

function encodeBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * @returns {{html: string, text: string}} the two clipboard representations
 */
export function serializeClipboardPayload(payload) {
  const titles = payload.concepts.map(({ label }) => label).filter((label) => label.length > 0);
  const encoded = ENCODING_PREFIX + encodeBase64Url(JSON.stringify(payload));
  const paragraphs = titles.map((title) => `<p>${escapeHtml(title)}</p>`).join('');
  return {
    html: `<meta charset="utf-8"><div ${CLIPBOARD_HTML_ATTRIBUTE}="${encoded}">${paragraphs}</div>`,
    text: titles.join('\n'),
  };
}

const BASE64URL = /^[A-Za-z0-9_-]*$/;

/**
 * Locate the marker attribute's value in clipboard HTML, however the browser
 * wrapped or re-quoted it. Plain string scanning is enough: the encoded value
 * contains no quote, `<` or `&`.
 *
 * @returns {{status: 'none'} | {status: 'malformed'} | {status: 'found', start: number, end: number}}
 */
function findMarkerValue(html) {
  if (typeof html !== 'string') return { status: 'none' };
  const marker = `${CLIPBOARD_HTML_ATTRIBUTE}=`;
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return { status: 'none' };
  const quote = html[markerIndex + marker.length];
  if (quote !== '"' && quote !== "'") return { status: 'malformed' };
  const start = markerIndex + marker.length + 1;
  const end = html.indexOf(quote, start);
  return end < 0 ? { status: 'malformed' } : { status: 'found', start, end };
}

/**
 * The marker value of clipboard HTML, or null without one. Clipboards rewrite
 * the HTML around it (a charset tag, a fragment wrapper), so compare this,
 * never the whole string, to recognise a copy this tab made.
 */
export function clipboardMarkerValue(html) {
  const found = findMarkerValue(html);
  return found.status === 'found' ? html.slice(found.start, found.end) : null;
}

/**
 * Find, decode and validate a payload inside clipboard HTML.
 *
 * @returns {{status: 'none'} | {status: 'invalid', reason: string} | {status: 'ok', payload: object}}
 */
export function extractClipboardPayload(html) {
  const found = findMarkerValue(html);
  if (found.status === 'none') return { status: 'none' };
  if (found.status === 'malformed') return { status: 'invalid', reason: 'malformed' };
  const { start, end } = found;
  if (end - start > CLIPBOARD_LIMITS.maxEncodedLength + ENCODING_PREFIX.length) {
    return { status: 'invalid', reason: 'too-large' };
  }
  const value = html.slice(start, end);
  if (!value.startsWith(ENCODING_PREFIX)) return { status: 'invalid', reason: 'unsupported-encoding' };
  const encoded = value.slice(ENCODING_PREFIX.length);
  if (!BASE64URL.test(encoded)) return { status: 'invalid', reason: 'malformed' };
  let raw;
  try {
    raw = JSON.parse(decodeBase64Url(encoded));
  } catch {
    return { status: 'invalid', reason: 'malformed' };
  }
  const result = validateClipboardPayload(raw);
  return result.ok ? { status: 'ok', payload: result.payload } : { status: 'invalid', reason: result.reason };
}

// --- Validation -------------------------------------------------------------

class PayloadError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function fail(reason) {
  throw new PayloadError(reason);
}

function isValidId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= CLIPBOARD_LIMITS.maxIdLength;
}

function readString(value, reason, fallback = undefined) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || value.length > CLIPBOARD_LIMITS.maxStringLength) fail(reason);
  return value;
}

function readFinite(value, reason) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > CLIPBOARD_LIMITS.maxCoordinate) {
    fail(reason);
  }
  return value;
}

/** Keys that would change an object's prototype or shadow its constructor. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isScalar(value) {
  return value === null
    || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= CLIPBOARD_LIMITS.maxStringLength);
}

function readAttributes(value, reason) {
  if (value === undefined) return {};
  if (!isPlainObject(value)) fail(reason);
  const attributes = {};
  for (const [name, item] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(name)) continue;
    if (name.length === 0 || name.length > 256) fail(reason);
    if (Array.isArray(item)) {
      if (!item.every(isScalar)) fail(reason);
      attributes[name] = item.slice();
    } else if (isScalar(item)) {
      attributes[name] = item;
    } else {
      fail(reason);
    }
  }
  return attributes;
}

// --- Wiki sanitising ---------------------------------------------------------
//
// Every node is rebuilt from an allow-list of the fields the wiki editor
// writes, with values checked by type and range. Wrong values reject the
// payload; inline styles become '' (the app never writes them, and a style can
// fetch remote resources for every viewer); a link to a URL the link dialog
// would not store keeps only its text; node state and unknown keys go.
// Missing fields get Lexical's defaults: its importJSON copies them as-is, and
// an undefined property would otherwise be synced into the Y.js tree.

const ELEMENT_FORMATS = new Set(['', 'left', 'start', 'center', 'right', 'end', 'justify']);
const DIRECTIONS = new Set(['ltr', 'rtl']);
const TEXT_MODES = new Set(['normal', 'token', 'segmented']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LIST_TYPES = new Set(['bullet', 'number', 'check']);
const MAX_TEXT_FORMAT = 2047; // every Lexical text format bit (bold … capitalize)
const MAX_INDENT = 50;

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'quote', 'list', 'code']);
const INLINE_TYPES = new Set(['text', 'linebreak', 'tab', 'link', 'wiki-link']);
const ALLOWED_CHILDREN = {
  root: BLOCK_TYPES,
  paragraph: INLINE_TYPES,
  heading: INLINE_TYPES,
  quote: INLINE_TYPES,
  code: new Set(['text', 'linebreak', 'tab']),
  list: new Set(['listitem']),
  listitem: new Set([...INLINE_TYPES, 'list']),
  link: new Set(['text', 'linebreak', 'tab']),
  'wiki-link': new Set(['text']),
};

function wikiInteger(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) fail('invalid-wiki');
  return value;
}

function wikiStringOrNull(value, maxLength = 2048) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > maxLength) fail('invalid-wiki');
  return value;
}

/** Copy `field` through `check` only when the node has it. */
function copyOptional(target, node, field, check) {
  if (Object.hasOwn(node, field)) target[field] = check(node[field]);
}

/** Copy `field` through `check`, or the editor's default when it is missing. */
function copyOrDefault(target, node, field, check, fallback) {
  target[field] = node[field] === undefined ? fallback : check(node[field]);
}

function sanitizeElementBase(node, target) {
  copyOrDefault(target, node, 'direction', (value) => {
    if (value !== null && !DIRECTIONS.has(value)) fail('invalid-wiki');
    return value;
  }, null);
  copyOrDefault(target, node, 'format', (value) => {
    if (!ELEMENT_FORMATS.has(value)) fail('invalid-wiki');
    return value;
  }, '');
  copyOrDefault(target, node, 'indent', (value) => wikiInteger(value, 0, MAX_INDENT), 0);
  copyOptional(target, node, 'textFormat', (value) => wikiInteger(value, 0, MAX_TEXT_FORMAT));
  copyOptional(target, node, 'textStyle', () => '');
}

function sanitizeTextFields(node, target) {
  copyOrDefault(target, node, 'format', (value) => wikiInteger(value, 0, MAX_TEXT_FORMAT), 0);
  copyOrDefault(target, node, 'detail', (value) => wikiInteger(value, 0, 3), 0);
  copyOrDefault(target, node, 'mode', (value) => {
    if (!TEXT_MODES.has(value)) fail('invalid-wiki');
    return value;
  }, 'normal');
  target.style = '';
}

function sanitizeWikiNode(node, depth) {
  if (!isPlainObject(node) || depth > CLIPBOARD_LIMITS.maxWikiDepth) fail('invalid-wiki');
  const { type } = node;
  if (typeof type !== 'string' || !EDITOR_NODE_TYPES.has(type)) fail('invalid-wiki');
  const target = { type };
  copyOrDefault(target, node, 'version', (value) => wikiInteger(value, 0, 1000), 1);

  switch (type) {
    case 'text':
    case 'tab':
      // Wiki prose may hold one long text run; the whole wiki is capped instead.
      if (typeof node.text !== 'string' || node.text.length > CLIPBOARD_LIMITS.maxWikiLength) fail('invalid-wiki');
      target.text = type === 'tab' ? '\t' : node.text;
      sanitizeTextFields(node, target);
      break;
    case 'linebreak':
      break;
    case 'heading':
      if (!HEADING_TAGS.has(node.tag)) fail('invalid-wiki');
      target.tag = node.tag;
      break;
    case 'list':
      if (!LIST_TYPES.has(node.listType)) fail('invalid-wiki');
      target.listType = node.listType;
      copyOrDefault(target, node, 'start', (value) => wikiInteger(value, 0, 1_000_000), 1);
      target.tag = node.listType === 'number' ? 'ol' : 'ul';
      break;
    case 'listitem':
      copyOrDefault(target, node, 'value', (value) => wikiInteger(value, 0, 1_000_000), 1);
      copyOptional(target, node, 'checked', (value) => {
        if (value !== undefined && typeof value !== 'boolean') fail('invalid-wiki');
        return value;
      });
      break;
    case 'code':
      copyOptional(target, node, 'language', (value) => (
        typeof value === 'string' && /^[A-Za-z0-9_+#.-]{0,32}$/.test(value) ? value : null
      ));
      break;
    case 'link':
      if (typeof node.url !== 'string' || node.url.length > 2048) fail('invalid-wiki');
      // Only what the editor's own link dialog stores. Any other URL
      // (javascript:, data:, a relative path) loses the link, not its text.
      target.url = normalizeExternalUrl(node.url);
      for (const field of ['rel', 'target', 'title']) {
        copyOrDefault(target, node, field, (value) => wikiStringOrNull(value, 256), null);
      }
      break;
    case 'wiki-link':
      if (typeof node.target !== 'string' || node.target.length > CLIPBOARD_LIMITS.maxStringLength) fail('invalid-wiki');
      target.target = node.target;
      if (node.targetId != null && !isValidId(node.targetId)) fail('invalid-wiki');
      target.targetId = node.targetId ?? null;
      target.displayText = wikiStringOrNull(node.displayText, CLIPBOARD_LIMITS.maxWikiLength);
      copyOrDefault(target, node, 'entityType', (value) => (
        typeof value === 'string' && value.length <= 256 ? value : null
      ), null);
      break;
    default:
      break;
  }

  const allowedChildren = ALLOWED_CHILDREN[type];
  if (!allowedChildren) {
    if (node.children !== undefined) fail('invalid-wiki');
    return target;
  }
  if (type !== 'linebreak') sanitizeElementBase(node, target);
  if (node.children === undefined) {
    target.children = [];
    return target;
  }
  if (!Array.isArray(node.children)) fail('invalid-wiki');
  // flatMap: a dropped link hands its text runs to its parent.
  target.children = node.children.flatMap((child) => {
    if (!isPlainObject(child) || !allowedChildren.has(child.type)) fail('invalid-wiki');
    return sanitizeWikiNode(child, depth + 1);
  });
  // A link's children are inline, and so are the children of whatever may hold a link.
  if (type === 'link' && target.url === null) return target.children;
  return target;
}

function validateWiki(wiki) {
  if (wiki === null || wiki === undefined) return null;
  if (!isPlainObject(wiki) || !isPlainObject(wiki.root) || wiki.root.type !== 'root') fail('invalid-wiki');
  if (JSON.stringify(wiki).length > CLIPBOARD_LIMITS.maxWikiLength) fail('invalid-wiki');
  return { root: sanitizeWikiNode(wiki.root, 1) };
}

function validateConcept(raw, seenIds) {
  if (!isPlainObject(raw) || !isValidId(raw.id) || seenIds.has(raw.id)) fail('invalid-concept');
  seenIds.add(raw.id);
  const typeName = readString(raw.type_name, 'invalid-concept');
  if (typeName.length === 0 || typeName.length > 256) fail('invalid-concept');
  const concept = {
    id: raw.id,
    type_name: typeName,
    label: readString(raw.label, 'invalid-concept'),
    description: readString(raw.description, 'invalid-concept', ''),
    x: readFinite(raw.x, 'invalid-concept'),
    y: readFinite(raw.y, 'invalid-concept'),
    has_wiki: raw.has_wiki === true,
    attributes: readAttributes(raw.attributes, 'invalid-concept'),
    wiki: null,
  };
  concept.wiki = validateWiki(raw.wiki);
  return concept;
}

function validateRelation(raw, conceptIds, seenIds, seenPairs) {
  if (!isPlainObject(raw) || !isValidId(raw.id) || seenIds.has(raw.id)) fail('invalid-relation');
  seenIds.add(raw.id);
  if (!isValidId(raw.source) || !isValidId(raw.target)) fail('invalid-relation');
  const relation = {
    id: raw.id,
    source: raw.source,
    target: raw.target,
    type_name: readString(raw.type_name, 'invalid-relation', ''),
    label_forward: readString(raw.label_forward, 'invalid-relation', ''),
    label_backward: readString(raw.label_backward, 'invalid-relation', ''),
    flipped_direction: raw.flipped_direction === true,
    description: readString(raw.description, 'invalid-relation', ''),
    attributes: readAttributes(raw.attributes, 'invalid-relation'),
  };
  // Relations that cannot exist in a graph are dropped, not fatal.
  if (!conceptIds.has(relation.source) || !conceptIds.has(relation.target)) return null;
  if (relation.source === relation.target) return null;
  const pair = [relation.source, relation.target].sort().join('\u0000');
  if (seenPairs.has(pair)) return null;
  seenPairs.add(pair);
  return relation;
}

/**
 * Validate an untrusted, already JSON-parsed payload. Unknown fields are
 * dropped; anything malformed rejects the whole payload.
 *
 * @returns {{ok: true, payload: object} | {ok: false, reason: string}}
 */
export function validateClipboardPayload(raw) {
  try {
    if (!isPlainObject(raw) || raw.kind !== CLIPBOARD_KIND) fail('not-a-graph-fragment');
    if (raw.version !== CLIPBOARD_VERSION) fail('unsupported-version');
    if (!isValidId(raw.id)) fail('invalid-id');
    const source = isPlainObject(raw.source) ? raw.source : {};
    const size = raw.size;
    const maxSize = 2 * CLIPBOARD_LIMITS.maxCoordinate;
    if (!isPlainObject(size)
      || typeof size.width !== 'number' || !Number.isFinite(size.width) || size.width < 0 || size.width > maxSize
      || typeof size.height !== 'number' || !Number.isFinite(size.height) || size.height < 0 || size.height > maxSize) {
      fail('invalid-size');
    }
    if (!Array.isArray(raw.concepts) || raw.concepts.length === 0) fail('invalid-concepts');
    const rawRelations = raw.relations === undefined ? [] : raw.relations;
    if (!Array.isArray(rawRelations)) fail('invalid-relations');
    if (raw.concepts.length + rawRelations.length > CLIPBOARD_LIMITS.maxRecords) fail('too-many-records');

    const conceptIds = new Set();
    const concepts = raw.concepts.map((concept) => validateConcept(concept, conceptIds));
    const relationIds = new Set();
    const pairs = new Set();
    const relations = rawRelations
      .map((relation) => validateRelation(relation, conceptIds, relationIds, pairs))
      .filter(Boolean);

    return {
      ok: true,
      payload: {
        kind: CLIPBOARD_KIND,
        version: CLIPBOARD_VERSION,
        id: raw.id,
        source: {
          kbSlug: typeof source.kbSlug === 'string' ? source.kbSlug.slice(0, 256) : '',
          schemaName: typeof source.schemaName === 'string' ? source.schemaName.slice(0, 256) : '',
        },
        size: { width: size.width, height: size.height },
        concepts,
        relations,
      },
    };
  } catch (error) {
    if (error instanceof PayloadError) return { ok: false, reason: error.reason };
    return { ok: false, reason: 'malformed' };
  }
}
