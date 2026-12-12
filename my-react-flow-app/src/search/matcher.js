/**
 * Compiles prepared query terms (see `prepareQuery`) into one `matches(entity)`
 * function. Rules: design section 3. Keys are resolved once at compile time;
 * `matches` only reads entity fields.
 */

import { isNodeUnfinished } from '../utils/nodeValidation';
import { normalizeKey, resolveKey } from './fieldCatalogue';

/**
 * @typedef {import('./queryLanguage').Term} Term
 * @typedef {import('./queryLanguage').Value} Value
 * @typedef {import('./fieldCatalogue').Catalogue} Catalogue
 * @typedef {{ index: number, reason: 'unknown-key' | 'bad-value' | 'no-value' | 'not-available' }} Problem
 */

export const UNTYPED_TYPE_NAME = 'unidentified_flying_concept';

const COMPARISONS = new Set(['>', '>=', '<', '<=']);
const BOOLEAN_WORDS = new Map([['true', true], ['yes', true], ['false', false], ['no', false]]);
const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const DATE_PERIOD = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T/;

/**
 * Text as compared by the query language: lowercase, accents removed.
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const present = (value) => value !== null && value !== undefined && value !== '';

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `normalize` is applied to the text between wildcards. */
function wildcardRegExp(text, normalize, anchored) {
  const pattern = text.split('*').map((part) => escapeRegExp(normalize(part))).join('.*');
  return new RegExp(anchored ? `^${pattern}$` : pattern, 's');
}

function stringPredicate(value, { normalize, contains }) {
  if (value.op === 'eq') {
    const wanted = normalize(value.text);
    return contains
      ? (raw) => normalize(raw).includes(wanted)
      : (raw) => normalize(raw) === wanted;
  }
  if (value.op === 'wildcard') {
    const pattern = wildcardRegExp(value.text, normalize, !contains);
    return (raw) => pattern.test(normalize(raw));
  }
  return null;
}

const toNumber = (raw) => (typeof raw === 'number' ? raw : Number(raw));

function numericPredicate(value, integer) {
  const parse = (text) => {
    const trimmed = text.trim();
    return (integer ? INTEGER : DECIMAL).test(trimmed) ? Number(trimmed) : null;
  };
  const check = (test) => (raw) => {
    const n = toNumber(raw);
    return !Number.isNaN(n) && test(n);
  };
  if (value.op === 'range') {
    const from = parse(value.from);
    const to = parse(value.to);
    if (from === null || to === null) return null;
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    return check((n) => n >= low && n <= high);
  }
  if (value.op !== 'eq' && !COMPARISONS.has(value.op)) return null;
  const n = parse(value.text);
  if (n === null) return null;
  switch (value.op) {
    case '>': return check((v) => v > n);
    case '>=': return check((v) => v >= n);
    case '<': return check((v) => v < n);
    case '<=': return check((v) => v <= n);
    default: return check((v) => v === n);
  }
}

function utcDay(year, monthIndex, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, monthIndex, day);
  return date.getTime();
}

/**
 * The moments a date value stands for: `YYYY`, `YYYY-MM`, `YYYY-MM-DD` (UTC) or one full timestamp.
 * @param {string} text
 * @returns {{ start: number, end: number } | null}  Half open: `start <= t < end`.
 */
export function parseDatePeriod(text) {
  const trimmed = text.trim();
  const match = DATE_PERIOD.exec(trimmed);
  if (!match) {
    const moment = TIMESTAMP.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
    return Number.isNaN(moment) ? null : { start: moment, end: moment + 1 };
  }
  const year = Number(match[1]);
  if (match[2] === undefined) return { start: utcDay(year, 0, 1), end: utcDay(year + 1, 0, 1) };
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  if (match[3] === undefined) return { start: utcDay(year, month - 1, 1), end: utcDay(year, month, 1) };
  const day = Number(match[3]);
  const start = utcDay(year, month - 1, day);
  if (new Date(start).getUTCMonth() !== month - 1) return null;
  return { start, end: utcDay(year, month - 1, day + 1) };
}

function datetimePredicate(value) {
  const check = (test) => (raw) => {
    const t = Date.parse(String(raw));
    return !Number.isNaN(t) && test(t);
  };
  if (value.op === 'range') {
    const from = parseDatePeriod(value.from);
    const to = parseDatePeriod(value.to);
    if (!from || !to) return null;
    const start = Math.min(from.start, to.start);
    const end = Math.max(from.end, to.end);
    return check((t) => t >= start && t < end);
  }
  if (value.op !== 'eq' && !COMPARISONS.has(value.op)) return null;
  const period = parseDatePeriod(value.text);
  if (!period) return null;
  const { start, end } = period;
  switch (value.op) {
    case '>': return check((t) => t >= end);
    case '>=': return check((t) => t >= start);
    case '<': return check((t) => t < start);
    case '<=': return check((t) => t < end);
    default: return check((t) => t >= start && t < end);
  }
}

function booleanPredicate(value) {
  if (value.op !== 'eq') return null;
  const wanted = BOOLEAN_WORDS.get(value.text.trim().toLowerCase());
  if (wanted === undefined) return null;
  return (raw) => raw === wanted || raw === String(wanted);
}

/**
 * Predicate over one non-empty stored value, or null when the value does not fit the type.
 * @param {Value} value
 * @param {string} valueType
 * @param {{ normalize?: (text: unknown) => string, contains?: boolean }} [options]
 * @returns {((raw: unknown) => boolean) | null}
 */
function scalarPredicate(value, valueType, { normalize = normalizeText, contains = false } = {}) {
  if (value.op === 'exists') return () => true;
  switch (valueType) {
    case 'integer': return numericPredicate(value, true);
    case 'double': return numericPredicate(value, false);
    case 'datetime': return datetimePredicate(value);
    case 'boolean': return booleanPredicate(value);
    default: return stringPredicate(value, { normalize, contains });
  }
}

/** Any stored value of the field (one, or each of a multi-valued list) satisfies any predicate. */
function valuesTest(get, predicates) {
  const any = predicates.length === 1
    ? predicates[0]
    : (raw) => predicates.some((predicate) => predicate(raw));
  return (entity) => {
    const stored = get(entity);
    if (Array.isArray(stored)) {
      for (const item of stored) if (present(item) && any(item)) return true;
      return false;
    }
    return present(stored) && any(stored);
  };
}

function predicatesFor(values, valueType, options) {
  const predicates = [];
  for (const value of values) {
    const predicate = scalarPredicate(value, valueType, options);
    if (!predicate) return null;
    predicates.push(predicate);
  }
  return predicates;
}

function entityType(entity) {
  return entity.type_name || UNTYPED_TYPE_NAME;
}

const TYPE_KEY_UNTYPED = normalizeKey(UNTYPED_TYPE_NAME);

function normalizeTypeName(text) {
  const key = normalizeKey(text);
  return key === 'untyped' ? TYPE_KEY_UNTYPED : key;
}

function compileStringKey(get, values, options) {
  const predicates = predicatesFor(values, 'string', options);
  return predicates && valuesTest(get, predicates);
}

function compileFieldKey(fields, values) {
  const tests = [];
  for (const field of fields) {
    const predicates = predicatesFor(values, field.valueType, undefined);
    if (!predicates) continue;
    const types = new Set(field.typeNames);
    const name = field.name;
    const test = valuesTest((entity) => entity[name], predicates);
    tests.push((entity) => types.has(entityType(entity)) && test(entity));
  }
  if (tests.length === 0) return null;
  if (tests.length === 1) return tests[0];
  return (entity) => {
    for (const test of tests) if (test(entity)) return true;
    return false;
  };
}

function compileFinished(values, schema) {
  let yes = false;
  let no = false;
  for (const value of values) {
    const text = value.op === 'eq' ? value.text.trim().toLowerCase() : '';
    if (text === 'yes') yes = true;
    else if (text === 'no') no = true;
    else return null;
  }
  if (yes && no) return () => true;
  return (entity) => isNodeUnfinished(entity, schema) === no;
}

const EVERY_CONCEPT = () => true;

/**
 * The fields a `has` or `has empty` value names, each as whether a concept has the field and whether it holds a
 * value. A concept has a base field, the title, the description and the wiki always; another field only when its
 * type has it.
 * @returns {Array<{ owns: (entity: object) => boolean, filled: (entity: object) => boolean }> | null}
 */
function presenceChecks(catalogue, name) {
  const key = normalizeKey(name);
  if (key === 'wiki') return [{ owns: EVERY_CONCEPT, filled: (entity) => Boolean(entity.has_wiki) }];
  if (key === 'title' || key === 'label') return [{ owns: EVERY_CONCEPT, filled: (entity) => present(entity.label) }];
  if (key === 'description') return [{ owns: EVERY_CONCEPT, filled: (entity) => present(entity.description) }];
  const exact = catalogue.fields.get(name);
  const resolution = exact ? null : resolveKey(catalogue, name);
  const fields = exact ? [exact] : resolution.kind === 'field' ? resolution.fields : [];
  if (fields.length === 0) return null;
  return fields.map(({ name: fieldName, base, typeNames }) => {
    const types = new Set(typeNames);
    return {
      owns: base ? EVERY_CONCEPT : (entity) => types.has(entityType(entity)),
      filled: (entity) => {
        const value = entity[fieldName];
        return Array.isArray(value) ? value.some(present) : present(value);
      },
    };
  });
}

/**
 * `has:` holds when one named field has a value; `has empty:` when the concept has one of the named fields and
 * none of them holds a value. Several values mean any of them.
 */
function compilePresence(values, catalogue, empty) {
  const tests = [];
  for (const value of values) {
    if (value.op !== 'eq') return null;
    const checks = presenceChecks(catalogue, value.text.trim());
    if (!checks) return null;
    const filled = (entity) => checks.some((check) => check.owns(entity) && check.filled(entity));
    tests.push(empty ? (entity) => checks.some((check) => check.owns(entity)) && !filled(entity) : filled);
  }
  return tests.length === 1 ? tests[0] : (entity) => tests.some((test) => test(entity));
}

function compileReserved(name, values, catalogue, schema) {
  switch (name) {
    case 'title': return compileStringKey((entity) => entity.label, values, {});
    case 'description': return compileStringKey((entity) => entity.description, values, {});
    case 'is a': return compileStringKey(entityType, values, { normalize: normalizeTypeName });
    case 'finished': return compileFinished(values, schema);
    case 'has': return compilePresence(values, catalogue, false);
    case 'has empty': return compilePresence(values, catalogue, true);
    default: return null;
  }
}

/** A term's test, or the reason it cannot be used. */
function compileTerm(term, catalogue, schema) {
  if (term.key === null) {
    const first = term.values[0];
    if (!first || (first.op === 'eq' && first.text === '')) return 'no-value';
    return compileStringKey((entity) => entity.label, term.values, { contains: true }) ?? 'bad-value';
  }
  const resolution = resolveKey(catalogue, term.key);
  if (resolution.kind === 'unknown') return 'unknown-key';
  if (resolution.kind === 'reserved' && resolution.name === 'wiki') return 'not-available';
  if (term.values.length === 0) return 'no-value';
  const test = resolution.kind === 'reserved'
    ? compileReserved(resolution.name, term.values, catalogue, schema)
    : compileFieldKey(resolution.fields, term.values);
  return test ?? 'bad-value';
}

/**
 * @param {Term[]} terms  Prepared terms (`prepareQuery`).
 * @param {Catalogue} catalogue
 * @param {object | null} schema  Schema payload, for `finished:yes` and `finished:no`.
 * @returns {{ matches: (entity: object) => boolean, problems: Problem[], active: boolean }}
 */
export function compileQuery(terms, catalogue, schema) {
  const tests = [];
  /** @type {Problem[]} */
  const problems = [];
  terms.forEach((term, index) => {
    const test = compileTerm(term, catalogue, schema);
    if (typeof test === 'string') {
      problems.push({ index, reason: test });
    } else {
      tests.push(term.negated ? (entity) => !test(entity) : test);
    }
  });
  const matches = (entity) => {
    for (const test of tests) if (!test(entity)) return false;
    return true;
  };
  return { matches, problems, active: tests.length > 0 };
}
