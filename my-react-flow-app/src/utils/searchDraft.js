import { canonicalizeTerms, resolveKey } from '../search/fieldCatalogue';
import { formatQuery, parseQuery } from '../search/queryLanguage';

/**
 * The search box's draft (design section 4): finished `key:value` terms are chips, the rest is text. Pure
 * functions over text; the box owns the state.
 */

/** Index of the last whitespace outside quotes, or -1. A quote protects what follows it to the end of the text. */
function lastBreak(text) {
  let inQuote = false;
  let at = -1;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '"') inQuote = !inQuote;
    else if (!inQuote && /\s/.test(text[i])) at = i;
  }
  return at;
}

const needsQuotes = (text) => /[\s,":]/.test(text);
const writeKey = (key) => (needsQuotes(key) ? `"${key}"` : key);

/** A typed word as the value of a term: quoted when the language would otherwise split it. */
export function writeValue(text) {
  return needsQuotes(text) ? `"${text.replaceAll('"', '')}"` : text;
}

/**
 * What a chip says: `type musician`, `birth_year 1920..1929`, `not has wiki`. A bare word is the title it
 * searches, written as typed. A short key (one word of several field names) says how many fields it stands for:
 * `year (3 fields) 1924`.
 *
 * @param {import('../search/queryLanguage').Term} term
 * @param {import('../search/fieldCatalogue').Catalogue} [catalogue]
 */
export function termLabel(term, catalogue = null) {
  if (term.key === null) return formatQuery([term]);
  const body = formatQuery([{ ...term, key: 'k', keyQuoted: false, negated: false }]).slice(2);
  const resolution = catalogue ? resolveKey(catalogue, term.key) : null;
  const key = resolution?.kind === 'field' && resolution.short
    ? `${term.key} (${resolution.fields.length} fields)`
    : term.key;
  return `${term.negated ? 'not ' : ''}${key}${body ? ` ${body.replaceAll(',', ', ')}` : ''}`;
}

/** The draft as one query. */
export function draftText(chips, text) {
  return [...chips, text].filter(Boolean).join(' ');
}

/**
 * Moves every finished term of `text` that has a key and a value into the chips (folding a key that is already a
 * chip into it, writing keys as field names) and leaves what is not finished: the word being typed, bare words,
 * and keys without a value.
 *
 * @param {string[]} chips  Chips so far, each the text of one term.
 * @param {string} text
 * @param {import('../search/fieldCatalogue').Catalogue} catalogue
 * @returns {{ chips: string[], text: string }}
 */
export function settleDraft(chips, text, catalogue) {
  const at = lastBreak(text);
  if (at < 0) return { chips, text };
  const finished = text.slice(0, at + 1);
  const tail = text.slice(at + 1);
  const terms = canonicalizeTerms([...chips.flatMap(parseQuery), ...parseQuery(finished)], catalogue);
  const isChip = (term) => term.key !== null && term.values.length > 0;
  const nextChips = terms.filter(isChip).map((term) => formatQuery([term]));
  const rest = terms.filter((term) => !isChip(term)).map((term) => term.raw);
  const nextText = rest.length > 0 ? `${rest.join(' ')} ${tail}` : tail;
  const unchanged = nextChips.length === chips.length && nextChips.every((chip, index) => chip === chips[index]);
  return { chips: unchanged ? chips : nextChips, text: nextText };
}

/**
 * What is being typed at the end of `text`.
 *
 * - `start`: nothing yet (the text is empty or ends after a space).
 * - `word`: a word, possibly negated, that is no key yet.
 * - `value`: a key and a colon, with the values before the last comma (`completed`) and the start of the one
 *   being typed (`prefix`, without its opening quote).
 *
 * `head` is the text before the token, with its trailing space.
 *
 * @param {string} text
 */
export function readToken(text) {
  const at = lastBreak(text);
  const head = text.slice(0, at + 1);
  const tail = text.slice(at + 1);
  if (tail === '') return { kind: 'start', head, negated: false };
  const negated = tail.startsWith('-');
  const body = negated ? tail.slice(1) : tail;
  let colon = -1;
  let key;
  if (body.startsWith('"')) {
    const close = body.indexOf('"', 1);
    if (close > 0 && body[close + 1] === ':') {
      colon = close + 1;
      key = body.slice(1, close);
    }
  } else {
    colon = body.indexOf(':');
    if (colon > 0) key = body.slice(0, colon);
    else colon = -1;
  }
  if (colon < 0) return { kind: 'word', head, negated, word: body.replace(/^"/, '') };
  const values = body.slice(colon + 1);
  let inQuote = false;
  let comma = -1;
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] === '"') inQuote = !inQuote;
    else if (!inQuote && values[i] === ',') comma = i;
  }
  return {
    kind: 'value',
    head,
    negated,
    key,
    completed: values.slice(0, comma + 1),
    prefix: values.slice(comma + 1).replace(/^"/, '').replace(/"$/, ''),
  };
}

/** The text with the token's key completed to `key` and a colon. */
export function withTokenKey(token, key) {
  return `${token.head}${token.negated ? '-' : ''}${writeKey(key)}:`;
}

/**
 * The text with the value being typed replaced by `written` (a value in written form, as the suggestions give
 * it). For a token that is no key yet, `key` says which key the value belongs to.
 */
export function withTokenValue(token, written, key = token.key) {
  const completed = token.kind === 'value' ? token.completed : '';
  return `${token.head}${token.negated ? '-' : ''}${writeKey(key)}:${completed}${written}`;
}

const PROBLEM_TEXT = {
  'unknown-key': 'no such field',
  'bad-value': 'value not understood',
  'no-value': 'no value',
  'not-available': 'not available yet',
};

/** What a chip says about a term that cannot be used (a `Problem.reason` of the matcher). */
export const problemText = (reason) => PROBLEM_TEXT[reason] ?? 'cannot be used';
