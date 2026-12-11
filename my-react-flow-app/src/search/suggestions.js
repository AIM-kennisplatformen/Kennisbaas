/**
 * What the search box offers while typing (design section 4): keys, values with
 * counts, concepts, and the fields that hold a word as a value. Pure functions.
 */

import { fuzzyFilter } from '../utils/fuzzyMatch';
import { normalizeKey, resolveKey } from './fieldCatalogue';
import { compileQuery, normalizeText, UNTYPED_TYPE_NAME } from './matcher';
import { formatQuery } from './queryLanguage';

/**
 * @typedef {import('./queryLanguage').Term} Term
 * @typedef {import('./fieldCatalogue').Catalogue} Catalogue
 * @typedef {import('./fieldCatalogue').Field} Field
 * @typedef {{ key: string, label: string, kind: 'reserved' | 'field', fieldCount?: number }} KeySuggestion
 * @typedef {{ text: string, label: string, count: number, kind: 'value' | 'range' }} ValueSuggestion
 */

const RANGE_WIDTH = 10;

// ── keys ────────────────────────────────────────────────────────────────

function reservedKeys(catalogue, withText) {
  const subset = catalogue.subsetFieldName;
  const keys = [{ key: 'is a', label: 'Concept type', kind: 'reserved' }];
  if (subset) {
    keys.push({ key: 'domain', label: catalogue.fields.get(subset)?.label ?? 'Domain', kind: 'reserved' });
  }
  keys.push(
    { key: 'finished', label: 'Completion status', kind: 'reserved' },
    { key: 'has', label: 'Field presence', kind: 'reserved' },
  );
  if (withText) {
    keys.push(
      { key: 'title', label: 'Title', kind: 'reserved' },
      { key: 'description', label: 'Description', kind: 'reserved' },
    );
  }
  return keys;
}

/** A field is left out of the list when a reserved key of the same spelling wins. */
function listedFields(catalogue) {
  const fields = [];
  for (const field of catalogue.fields.values()) {
    if (resolveKey(catalogue, field.name).kind === 'field') fields.push(field);
  }
  return fields;
}

/** Whole words shared by several field names (`year` of `birth_year`, `formed_year`). */
function shortKeys(catalogue) {
  const counts = new Map();
  for (const field of catalogue.fields.values()) {
    for (const word of new Set(field.name.split('_').map(normalizeKey))) {
      if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  const keys = [];
  for (const [word, count] of counts) {
    if (count < 2) continue;
    const resolution = resolveKey(catalogue, word);
    if (resolution.kind === 'field' && resolution.short) {
      keys.push({ key: word, label: `${word} (${resolution.fields.length} fields)`, kind: 'field', fieldCount: resolution.fields.length });
    }
  }
  return keys;
}

/**
 * Keys to offer for what has been typed so far.
 * @param {Catalogue} catalogue
 * @param {string} prefix
 * @returns {KeySuggestion[]}
 */
export function suggestKeys(catalogue, prefix) {
  const wanted = normalizeKey(prefix);
  const fields = listedFields(catalogue).map((field) => ({ key: field.name, label: field.label, kind: /** @type {const} */ ('field') }));
  if (!wanted) return [...reservedKeys(catalogue, false), ...fields];

  const candidates = [...reservedKeys(catalogue, true), ...fields, ...shortKeys(catalogue)].map((entry) => ({
    entry,
    spellings: [normalizeKey(entry.key), normalizeKey(entry.label), ...entry.key.split('_').map(normalizeKey)],
    text: `${entry.key} ${entry.label}`,
  }));
  const direct = candidates.filter((candidate) => candidate.spellings.some((spelling) => spelling.startsWith(wanted)));
  const rest = candidates.filter((candidate) => !direct.includes(candidate));
  const fuzzy = fuzzyFilter(rest, normalizeText(prefix).trim(), (candidate) => normalizeText(candidate.text));
  return [...direct, ...fuzzy].map((candidate) => candidate.entry);
}

// ── values ──────────────────────────────────────────────────────────────

const entityType = (entity) => entity.type_name || UNTYPED_TYPE_NAME;
const typeText = (name) => (name === UNTYPED_TYPE_NAME ? 'untyped' : name);

/** The key as `canonicalizeTerms` writes it. */
function canonicalKeyOf(catalogue, rawKey) {
  const resolution = resolveKey(catalogue, rawKey);
  if (resolution.kind === 'reserved') return resolution.name;
  if (resolution.kind === 'field' && !resolution.short && resolution.fields.length === 1) return resolution.fields[0].name;
  return normalizeKey(rawKey);
}

/** The written form of a value after `key:`; quotes added when the value needs them. */
function writtenForm(text) {
  return formatQuery([{ key: 'k', keyQuoted: false, negated: false, values: [{ op: 'eq', text, quoted: false }], raw: '' }]).slice(2);
}

const asList = (stored) => (Array.isArray(stored) ? stored : [stored]);
const present = (value) => value !== null && value !== undefined && value !== '';

function utcDay(raw) {
  const moment = Date.parse(String(raw));
  return Number.isNaN(moment) ? null : new Date(moment).toISOString().slice(0, 10);
}

/**
 * What an entity offers as candidate values for one key. Each item has a `group`
 * (one candidate per group), its `text` and `label`, and `kind`. Range candidates of
 * numeric and datetime fields carry `from`, `to` (numbers only) and the `bucket` the value falls in.
 * @returns {(entity: object) => Array<{ group: string, text: string, label: string, kind: 'value' | 'range', from?: number, to?: number, bucket?: number }>}
 */
function candidateSource(resolution, catalogue) {
  if (resolution.kind === 'reserved') {
    switch (resolution.name) {
      case 'is a':
        return (entity) => {
          const text = typeText(entityType(entity));
          return [{ group: normalizeKey(text), text, label: text, kind: 'value' }];
        };
      case 'domain': {
        const field = catalogue.fields.get(catalogue.subsetFieldName);
        const types = new Set(field?.typeNames ?? []);
        return (entity) => (types.has(entityType(entity))
          ? asList(entity[field.name]).filter(present).map((value) => ({ group: normalizeKey(value), text: String(value), label: String(value), kind: 'value' }))
          : []);
      }
      default:
        return () => [];
    }
  }
  const sources = resolution.fields.map((field) => ({ field, types: new Set(field.typeNames) }));
  return (entity) => {
    const out = [];
    const type = entityType(entity);
    for (const { field, types } of sources) {
      if (!types.has(type)) continue;
      for (const value of asList(entity[field.name])) {
        if (!present(value)) continue;
        out.push(...fieldCandidates(field.valueType, value));
      }
    }
    return out;
  };
}

function fieldCandidates(valueType, value) {
  switch (valueType) {
    case 'integer':
    case 'double': {
      const n = Number(value);
      if (Number.isNaN(n)) return [];
      const text = String(n);
      const items = [{ group: `v:${text}`, text, label: text, kind: 'value' }];
      const low = Math.floor(n / RANGE_WIDTH) * RANGE_WIDTH;
      // Both ends of a range are included, so a double on a boundary also lies in the range below.
      const lows = valueType === 'double' && n === low ? [low, low - RANGE_WIDTH] : [low];
      for (const from of lows) {
        const to = valueType === 'double' ? from + RANGE_WIDTH : from + RANGE_WIDTH - 1;
        const label = `${from}..${to}`;
        items.push({ group: `r:${from}`, text: label, label, kind: 'range', from, to, bucket: low });
      }
      return items;
    }
    case 'datetime': {
      const day = utcDay(value);
      if (day === null) return [];
      return [
        { group: `v:${day}`, text: day, label: day, kind: 'value' },
        { group: `r:${day.slice(0, 4)}`, text: day.slice(0, 4), label: day.slice(0, 4), kind: 'range', from: Number(day.slice(0, 4)), bucket: Number(day.slice(0, 4)) },
      ];
    }
    case 'boolean': {
      const text = value === true || value === 'true' ? 'true' : 'false';
      return [{ group: text, text, label: text, kind: 'value' }];
    }
    default: {
      const text = String(value);
      return [{ group: normalizeText(text), text, label: text, kind: 'value' }];
    }
  }
}

function valueOf(candidate) {
  if (candidate.kind === 'range' && candidate.to !== undefined) {
    return { op: /** @type {const} */ ('range'), from: String(candidate.from), to: String(candidate.to) };
  }
  return { op: /** @type {const} */ ('eq'), text: candidate.text, quoted: true };
}

const termFor = (key, values) => ({ key, keyQuoted: false, negated: false, values, raw: '' });

function fixedValues(key, catalogue) {
  if (key === 'finished') return ['yes', 'no'];
  if (key !== 'has') return null;
  return [...new Set(['wiki', 'title', 'description', ...catalogue.fields.keys()])]
    .flatMap((name) => [name, `no ${name}`]);
}

/**
 * Values the key has on the given entities, each with the number of concepts the
 * draft would match with that value added to it. Only fixed choices include zero counts.
 * Values come most frequent first, ranges after them in ascending order.
 * @param {string} key
 * @param {Term[]} draftTerms  Prepared terms of the draft, without the term being typed.
 * @param {object[]} entities
 * @param {Catalogue} catalogue
 * @param {object | null} schema
 * @param {string} [prefix]
 * @returns {ValueSuggestion[]}
 */
export function suggestValues(key, draftTerms, entities, catalogue, schema, prefix = '') {
  const resolution = resolveKey(catalogue, key);
  if (resolution.kind === 'unknown'
    || (resolution.kind === 'reserved' && !['is a', 'domain', 'finished', 'has'].includes(resolution.name))) return [];

  const canonical = canonicalKeyOf(catalogue, key);
  const identity = normalizeKey(canonical);
  const sameKey = (term) => term.key !== null && normalizeKey(term.key) === identity;

  // The same key given twice means either value, so earlier values of that key join the candidate.
  const earlier = draftTerms.filter((term) => sameKey(term) && !term.negated && term.values.length > 0);
  const earlierTerm = earlier.length > 0
    ? termFor(canonical, earlier.flatMap((term) => term.values))
    : null;
  const earlierQuery = earlierTerm ? compileQuery([earlierTerm], catalogue, schema) : null;
  const useEarlier = earlierQuery?.active === true;

  const rest = compileQuery(draftTerms.filter((term) => !sameKey(term) || term.negated), catalogue, schema);
  const pool = rest.active ? entities.filter(rest.matches) : entities;
  const base = useEarlier ? new Set(pool.filter(earlierQuery.matches)) : null;

  const wanted = normalizeText(prefix).trim().replace(/^"|"$/g, '');
  const earlierTexts = useEarlier ? new Set(earlier.flatMap((term) => term.values.map((value) => normalizeText(value.text ?? '')))) : null;
  const matchesPrefix = (text) => normalizeText(text).includes(wanted) && !earlierTexts?.has(normalizeText(text));
  const fixed = fixedValues(canonical, catalogue);
  if (fixed) {
    return fixed.filter(matchesPrefix).map((label) => {
      const term = termFor(canonical, [{ op: 'eq', text: label, quoted: false }]);
      const query = compileQuery([term], catalogue, schema);
      let count = base?.size ?? 0;
      for (const entity of pool) {
        if (!base?.has(entity) && query.matches(entity)) count += 1;
      }
      return { text: formatQuery([term]).slice(canonical.length + 1), label, count, kind: /** @type {const} */ ('value') };
    }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }

  const source = candidateSource(resolution, catalogue);
  const groups = new Map();
  for (const entity of pool) {
    for (const candidate of source(entity)) {
      let group = groups.get(candidate.group);
      if (!group) {
        group = { candidate, members: new Set() };
        groups.set(candidate.group, group);
      }
      group.members.add(entity);
    }
  }

  const values = [];
  const ranges = [];
  for (const { candidate, members } of groups.values()) {
    if (candidate.kind === 'range') {
      ranges.push({ candidate, members });
      continue;
    }
    values.push({ candidate, members });
  }

  const count = ({ candidate, members }) => {
    const query = compileQuery([termFor(canonical, [valueOf(candidate)])], catalogue, schema);
    let total = base ? base.size : 0;
    for (const member of members) {
      if ((!base || !base.has(member)) && query.matches(member)) total += 1;
    }
    return total;
  };
  const narrowed = ({ candidate }) => matchesPrefix(candidate.label);

  const result = values.filter(narrowed).map((group) => ({
    text: writtenForm(group.candidate.text),
    label: group.candidate.label,
    count: count(group),
    kind: /** @type {const} */ ('value'),
  })).filter((item) => item.count > 0);
  result.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  // Ranges only help when the values span more than one decade or year.
  if (new Set(ranges.map(({ candidate }) => candidate.bucket)).size > 1) {
    ranges.sort((a, b) => a.candidate.from - b.candidate.from);
    for (const group of ranges) {
      if (!narrowed(group)) continue;
      const total = count(group);
      if (total > 0) result.push({ text: group.candidate.text, label: group.candidate.label, count: total, kind: 'range' });
    }
  }
  return result;
}

// ── concepts and fields holding a value ─────────────────────────────────

/**
 * Concepts whose title resembles the word, best first. Typo tolerant; accents and case are ignored.
 * @param {string} word
 * @param {object[]} entities
 * @param {number} [limit]
 * @returns {object[]}
 */
export function suggestConcepts(word, entities, limit = 8) {
  const query = normalizeText(word ?? '').trim();
  if (!query) return [];
  return fuzzyFilter(entities, query, (entity) => normalizeText(entity.label ?? ''), limit);
}

/**
 * The fields that hold the value on some concept, with the number of concepts, most first.
 * The value must equal a whole stored value (text ignores case and accents).
 * @param {string} value
 * @param {object[]} entities
 * @param {Catalogue} catalogue
 * @param {object | null} schema
 * @returns {Array<{ field: Field, count: number }>}
 */
export function fieldsHolding(value, entities, catalogue, schema) {
  const text = String(value ?? '').trim();
  if (!text) return [];
  const found = [];
  for (const field of catalogue.fields.values()) {
    const query = compileQuery([termFor(field.name, [{ op: 'eq', text, quoted: true }])], catalogue, schema);
    if (!query.active) continue;
    let count = 0;
    for (const entity of entities) if (query.matches(entity)) count += 1;
    if (count > 0) found.push({ field, count });
  }
  return found.sort((a, b) => b.count - a.count || a.field.name.localeCompare(b.field.name));
}
