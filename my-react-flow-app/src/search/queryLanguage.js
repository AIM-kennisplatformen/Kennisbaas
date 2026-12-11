/**
 * Query language of the map search box: text <-> terms. Pure functions.
 *
 * Grammar (design section 3, "Terms"): a term is `[-]word`, `[-]"phrase"`, or `[-]key:value[,value...]`.
 * Quotes protect spaces, commas, colons and the special characters `*`, `>`, `<` and `..`.
 */

/**
 * @typedef {{ op: 'eq', text: string, quoted: boolean }
 *   | { op: 'wildcard', text: string }
 *   | { op: 'exists' }
 *   | { op: '>' | '>=' | '<' | '<=', text: string }
 *   | { op: 'range', from: string, to: string }} Value
 * @typedef {{ key: string | null, keyQuoted: boolean, negated: boolean, values: Value[], raw: string }} Term
 */

const COMPARISONS = ['>=', '<=', '>', '<'];

const isSpace = (ch) => /\s/.test(ch);

/**
 * Read one term starting at `start` (which is not whitespace).
 * Returns the characters, each marked as inside quotes or not, and the index after the term.
 */
function readTermChars(text, start) {
  const chars = [];
  let i = start;
  let inQuote = false;
  while (i < text.length) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '"') inQuote = false;
      else chars.push({ ch, q: true });
    } else if (ch === '"') {
      inQuote = true;
    } else if (isSpace(ch)) {
      break;
    } else {
      chars.push({ ch, q: false });
    }
    i += 1;
  }
  return { chars, end: i };
}

const joinChars = (chars) => chars.map((c) => c.ch).join('');
const anyQuoted = (chars) => chars.some((c) => c.q);

function parseEqOrWildcard(chars) {
  const text = joinChars(chars);
  if (anyQuoted(chars)) return { op: 'eq', text, quoted: true };
  if (text === '*') return { op: 'exists' };
  if (text.includes('*')) return { op: 'wildcard', text };
  return { op: 'eq', text, quoted: false };
}

/** A value of a `key:` term: comparisons and ranges apply on top of the bare-word forms. */
function parseKeyedValue(chars) {
  const op = COMPARISONS.find((candidate) => chars.length >= candidate.length
    && chars.slice(0, candidate.length).every((c, index) => !c.q && c.ch === candidate[index]));
  if (op) {
    const rest = chars.slice(op.length);
    return rest.length ? { op, text: joinChars(rest) } : null;
  }
  const value = parseEqOrWildcard(chars);
  if (value.op !== 'eq' || value.quoted) return value;
  const at = value.text.indexOf('..');
  if (at > 0 && at + 2 < value.text.length) {
    return { op: 'range', from: value.text.slice(0, at), to: value.text.slice(at + 2) };
  }
  return value;
}

function splitValues(chars) {
  const groups = [[]];
  for (const c of chars) {
    if (!c.q && c.ch === ',') groups.push([]);
    else groups[groups.length - 1].push(c);
  }
  return groups.filter((group) => group.length > 0);
}

/**
 * @param {string} text
 * @returns {Term[]}
 */
export function parseQuery(text) {
  const source = typeof text === 'string' ? text : '';
  const terms = [];
  let i = 0;
  while (i < source.length) {
    if (isSpace(source[i])) {
      i += 1;
      continue;
    }
    const start = i;
    let negated = false;
    if (source[i] === '-') {
      if (i + 1 >= source.length || isSpace(source[i + 1])) {
        i += 1;
        continue;
      }
      negated = true;
      i += 1;
    }
    const { chars, end } = readTermChars(source, i);
    i = end;
    if (chars.length === 0) continue;

    const raw = source.slice(start, end);
    const colon = chars.findIndex((c) => !c.q && c.ch === ':');
    if (colon > 0) {
      const keyChars = chars.slice(0, colon);
      terms.push({
        key: joinChars(keyChars),
        keyQuoted: anyQuoted(keyChars),
        negated,
        values: splitValues(chars.slice(colon + 1)).map(parseKeyedValue).filter(Boolean),
        raw,
      });
    } else {
      terms.push({ key: null, keyQuoted: false, negated, values: [parseEqOrWildcard(chars)], raw });
    }
  }
  return terms;
}

const NEEDS_QUOTES = /[\s,":]/;

function quote(text) {
  return `"${text.replaceAll('"', '')}"`;
}

function formatKey(term) {
  return term.keyQuoted || NEEDS_QUOTES.test(term.key) ? quote(term.key) : term.key;
}

function formatEq(value, bare) {
  const { text } = value;
  const special = text === ''
    || value.quoted
    || NEEDS_QUOTES.test(text)
    || text.includes('*')
    || (bare ? text.startsWith('-') : /^[<>]|^\.\.|\.\.$|.\.\../.test(text));
  return special ? quote(text) : text;
}

function formatValue(value, bare) {
  switch (value.op) {
    case 'eq': return formatEq(value, bare);
    case 'wildcard': return value.text;
    case 'exists': return '*';
    case 'range': return `${value.from}..${value.to}`;
    default: return NEEDS_QUOTES.test(value.text) ? `${value.op}${quote(value.text)}` : `${value.op}${value.text}`;
  }
}

/**
 * @param {Term[]} terms
 * @returns {string}
 */
export function formatQuery(terms) {
  return terms.map((term) => {
    const bare = term.key === null;
    const body = term.values.map((value) => formatValue(value, bare)).join(',');
    return `${term.negated ? '-' : ''}${bare ? '' : `${formatKey(term)}:`}${body}`;
  }).join(' ');
}
