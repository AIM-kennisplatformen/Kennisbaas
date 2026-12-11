/**
 * The keys a query may use: the schema's fields plus the reserved keys, with the
 * spelling rules of design section 3 ("Spelling of keys", "Short keys").
 * Pure functions of a schema and the team subset.
 */

import { formatQuery, parseQuery } from './queryLanguage';

/**
 * @typedef {{ name: string, label: string, valueType: string, multiValued: boolean,
 *   options: string[] | null, typeNames: string[], base: boolean }} Field
 * @typedef {{ fields: Map<string, Field>, subsetFieldName: string | null,
 *   collisions: Array<{ normalized: string, names: string[] }> }} Catalogue
 * @typedef {{ kind: 'reserved', name: string }
 *   | { kind: 'field', fields: Field[], short: boolean }
 *   | { kind: 'unknown' }} Resolution
 */

const RESERVED_KEYS = new Map([
  ['title', 'title'], ['description', 'description'], ['isa', 'is a'], ['domain', 'domain'],
  ['finished', 'finished'], ['has', 'has'], ['wiki', 'wiki'],
]);

// Fields the editor keeps for itself, plus `label` and `description`, which are the reserved `title` and `description`.
const NOT_SEARCHABLE_FIELDS = new Set([
  'concept_uuid', 'position_x', 'position_y', 'has_wiki', 'is_unplaced', 'created_at', 'updated_at',
  'type_name', 'wiki_content', 'label', 'description',
]);

/**
 * Lowercase, accents folded, letters and digits only.
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeKey(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function unionOptions(existing, incoming) {
  if (!incoming) return existing;
  if (!existing) return [...incoming];
  return [...new Set([...existing, ...incoming])];
}

function addField(fields, attribute, typeName, base) {
  if (!attribute?.name || NOT_SEARCHABLE_FIELDS.has(attribute.name)) return;
  const options = Array.isArray(attribute.options) ? attribute.options : null;
  const known = fields.get(attribute.name);
  if (!known) {
    fields.set(attribute.name, {
      name: attribute.name,
      label: attribute.label || attribute.name,
      valueType: attribute.value_type,
      multiValued: Boolean(attribute.multi_valued),
      options: options ? [...options] : null,
      typeNames: typeName === null ? [] : [typeName],
      base,
    });
    return;
  }
  known.multiValued ||= Boolean(attribute.multi_valued);
  known.options = unionOptions(known.options, options);
  known.base ||= base;
  if (typeName !== null && !known.typeNames.includes(typeName)) known.typeNames.push(typeName);
}

/**
 * Lookup tables over a catalogue's fields: normalized name or label -> fields,
 * and normalized word of a field name (split on `_`) -> fields.
 */
function indexFields(fields) {
  const aliases = new Map();
  const words = new Map();
  const push = (table, key, field) => {
    if (!key) return;
    const list = table.get(key);
    if (!list) table.set(key, [field]);
    else if (!list.includes(field)) list.push(field);
  };
  for (const field of fields.values()) {
    push(aliases, normalizeKey(field.name), field);
    push(aliases, normalizeKey(field.label), field);
    for (const word of field.name.split('_')) push(words, normalizeKey(word), field);
  }
  return { aliases, words };
}

const indexes = new WeakMap();

function indexOf(catalogue) {
  let index = indexes.get(catalogue.fields);
  if (!index) {
    index = indexFields(catalogue.fields);
    indexes.set(catalogue.fields, index);
  }
  return index;
}

/**
 * @param {object | null | undefined} schema  Schema payload (`base_attributes`, `concept_types[].attributes`).
 * @param {{ fieldName?: string | null } | null | undefined} graphSubset  `getGraphSubsetFromSchema(schema)`.
 * @returns {Catalogue}
 */
export function buildFieldCatalogue(schema, graphSubset) {
  const conceptTypes = Array.isArray(schema?.concept_types) ? schema.concept_types : [];
  const typeNames = conceptTypes.map((type) => type.type_name);
  const fields = new Map();

  for (const attribute of schema?.base_attributes ?? []) addField(fields, attribute, null, true);
  for (const type of conceptTypes) {
    for (const attribute of type.attributes ?? []) addField(fields, attribute, type.type_name, false);
  }
  for (const field of fields.values()) {
    if (field.base) field.typeNames = [...typeNames];
  }

  const subsetFieldName = typeof graphSubset?.fieldName === 'string' && graphSubset.fieldName
    ? graphSubset.fieldName
    : null;

  const { aliases } = indexFields(fields);
  const collisions = [];
  for (const [normalized, list] of aliases) {
    const reserved = RESERVED_KEYS.has(normalized) && (normalized !== 'domain' || subsetFieldName !== null);
    // The subset field is what the reserved `domain` key means, so sharing its spelling is no clash.
    const names = list
      .map((field) => field.name)
      .filter((name) => !(normalized === 'domain' && name === subsetFieldName));
    if (reserved ? names.length >= 1 : names.length >= 2) collisions.push({ normalized, names });
  }

  return { fields, subsetFieldName, collisions };
}

/**
 * @param {Catalogue} catalogue
 * @param {string} rawKey
 * @returns {Resolution}
 */
export function resolveKey(catalogue, rawKey) {
  const key = normalizeKey(rawKey);
  if (!key) return { kind: 'unknown' };
  if (RESERVED_KEYS.has(key) && (key !== 'domain' || catalogue.subsetFieldName)) {
    return { kind: 'reserved', name: RESERVED_KEYS.get(key) };
  }
  const { aliases, words } = indexOf(catalogue);
  const exact = aliases.get(key);
  if (exact) return { kind: 'field', fields: exact, short: false };
  const shared = words.get(key);
  if (shared && shared.length > 1) return { kind: 'field', fields: shared, short: true };
  return { kind: 'unknown' };
}

const isPlainWord = (term) => term.key === null
  && !term.negated
  && term.values.length === 1
  && term.values[0].op === 'eq'
  && !term.values[0].quoted;

/**
 * Join the bare words before a `key:` into a known key, longest first:
 * `miles birth year:1924` -> bare `miles` and key `birth year`.
 * @param {import('./queryLanguage').Term[]} terms
 * @param {Catalogue} catalogue
 * @returns {import('./queryLanguage').Term[]}
 */
export function mergeSpacedKeys(terms, catalogue) {
  const result = [];
  for (const term of terms) {
    if (term.key === null || term.keyQuoted) {
      result.push(term);
      continue;
    }
    let run = 0;
    while (run < result.length && isPlainWord(result[result.length - 1 - run])) run += 1;
    let merged = term;
    for (let count = run; count >= 1; count -= 1) {
      const words = result.slice(result.length - count);
      const key = [...words.map((word) => word.values[0].text), term.key].join(' ');
      if (resolveKey(catalogue, key).kind === 'unknown') continue;
      result.length -= count;
      merged = {
        ...term,
        key,
        raw: [...words.map((word) => word.raw), term.raw].join(' '),
      };
      break;
    }
    result.push(merged);
  }
  return result;
}

/** The key as the filter writes it, or null when the key is not known. */
function canonicalKey(term, catalogue) {
  const resolution = resolveKey(catalogue, term.key);
  if (resolution.kind === 'reserved') return resolution.name;
  if (resolution.kind === 'unknown') return null;
  return resolution.fields.length === 1 && !resolution.short ? resolution.fields[0].name : normalizeKey(term.key);
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge spaced keys, write keys as the schema's field names, and fold positive
 * terms with the same key into one comma list.
 * @param {import('./queryLanguage').Term[]} terms
 * @param {Catalogue} catalogue
 * @returns {import('./queryLanguage').Term[]}
 */
export function canonicalizeTerms(terms, catalogue) {
  const result = [];
  const positiveAt = new Map();
  for (const term of mergeSpacedKeys(terms, catalogue)) {
    if (term.key === null) {
      result.push(term);
      continue;
    }
    const key = canonicalKey(term, catalogue);
    const written = key ?? term.key;
    const identity = normalizeKey(written) || written;
    const folds = !term.negated && term.values.length > 0;
    const earlier = folds ? positiveAt.get(identity) : undefined;
    if (earlier !== undefined) {
      const known = result[earlier];
      const added = term.values.filter((value) => !known.values.some((v) => sameValue(v, value)));
      const folded = { ...known, values: [...known.values, ...added] };
      result[earlier] = { ...folded, raw: formatQuery([folded]) };
      continue;
    }
    let next = term;
    if (key !== null && (key !== term.key || term.keyQuoted)) {
      next = { ...term, key, keyQuoted: false };
      next.raw = formatQuery([next]);
    }
    if (folds) positiveAt.set(identity, result.length);
    result.push(next);
  }
  return result;
}

/**
 * @param {string} text
 * @param {Catalogue} catalogue
 * @returns {import('./queryLanguage').Term[]}
 */
export function prepareQuery(text, catalogue) {
  return canonicalizeTerms(parseQuery(text), catalogue);
}
