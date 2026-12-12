import { describe, expect, it } from 'vitest';

import {
  buildFieldCatalogue,
  canonicalizeTerms,
  mergeSpacedKeys,
  normalizeKey,
  prepareQuery,
  resolveKey,
} from '../../src/search/fieldCatalogue';
import { formatQuery, parseQuery } from '../../src/search/queryLanguage';
import { getGraphSubsetFromSchema } from '../../src/store/schemaAtom';

import musicSchema from '../fixtures/musicSchema.json';

const NO_SUBSET = getGraphSubsetFromSchema(musicSchema);

const attribute = (name, valueType = 'string', extra = {}) => ({
  name,
  label: name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
  value_type: valueType,
  required: false,
  multi_valued: false,
  ...extra,
});

/** The music schema with a `domain` subset field on two of its types. */
const subsetSchema = {
  ...musicSchema,
  graph_subset_field: 'domain',
  graph_subset: { field_name: 'domain', values: ['Jazz', 'Rock'], assigned_values: ['Jazz'] },
  concept_types: musicSchema.concept_types.map((type) => (
    ['musician', 'band'].includes(type.type_name)
      ? { ...type, attributes: [attribute('domain', 'string', { multi_valued: true }), ...type.attributes] }
      : type
  )),
};

const music = buildFieldCatalogue(musicSchema, NO_SUBSET);
const withSubset = buildFieldCatalogue(subsetSchema, getGraphSubsetFromSchema(subsetSchema));

/** One integer field whose label is not a respelling of its name. */
const labelled = buildFieldCatalogue({
  concept_types: [{ type_name: 'a', attributes: [attribute('born', 'integer', { label: 'Year of Birth' })] }],
  base_attributes: [],
}, { fieldName: null });

const fieldNames = (resolution) => resolution.fields.map((field) => field.name).sort();

describe('normalizeKey', () => {
  it.each([
    ['birth_year', 'birthyear'],
    ['birthYear', 'birthyear'],
    ['birth-year', 'birthyear'],
    ['Birth Year', 'birthyear'],
    ['birthyear', 'birthyear'],
    ['  BIRTH__YEAR ', 'birthyear'],
    ['Café', 'cafe'],
    ['naïve ńame', 'naivename'],
    ['Größe', 'große'],
    ['年份', '年份'],
    ['year 2', 'year2'],
    ['', ''],
    [null, ''],
    [undefined, ''],
    ['---', ''],
  ])('%j -> %j', (text, expected) => {
    expect(normalizeKey(text)).toBe(expected);
  });
});

describe('buildFieldCatalogue', () => {
  it('collects the fields of every type with their types and metadata', () => {
    expect(music.fields.get('birth_year')).toEqual({
      name: 'birth_year',
      label: 'Birth Year',
      valueType: 'integer',
      multiValued: false,
      options: null,
      typeNames: ['musician'],
      base: false,
    });
    expect(music.fields.get('band_status')).toMatchObject({
      typeNames: ['band'],
      options: ['active', 'disbanded', 'on hiatus'],
    });
  });

  it('lists a field that several types have once, with all of its types', () => {
    expect(music.fields.get('image_url').typeNames).toEqual(['musician', 'band', 'instrument']);
    expect(music.fields.get('image_url').base).toBe(false);
  });

  it('leaves out the fields the editor keeps for itself, and the reserved title and description', () => {
    const names = [
      'concept_uuid', 'position_x', 'position_y', 'has_wiki', 'is_unplaced', 'created_at', 'updated_at',
      'type_name', 'wiki_content', 'label', 'description',
    ];
    const catalogue = buildFieldCatalogue({
      concept_types: [{ type_name: 'a', attributes: [attribute('ok')] }],
      base_attributes: names.map((name) => attribute(name)),
    }, { fieldName: null });
    expect([...catalogue.fields.keys()]).toEqual(['ok']);
  });

  it('gives a base field every concept type', () => {
    const schema = {
      concept_types: [
        { type_name: 'a', attributes: [attribute('x')] },
        { type_name: 'b', attributes: [] },
      ],
      base_attributes: [attribute('shared')],
    };
    const catalogue = buildFieldCatalogue(schema, { fieldName: null });
    expect(catalogue.fields.get('shared')).toMatchObject({ base: true, typeNames: ['a', 'b'] });
    expect(catalogue.fields.get('x')).toMatchObject({ base: false, typeNames: ['a'] });
  });

  it('merges multi-valued flags and options of a field declared on several types', () => {
    const schema = {
      concept_types: [
        { type_name: 'a', attributes: [attribute('tag', 'string', { options: ['x'] })] },
        { type_name: 'b', attributes: [attribute('tag', 'string', { multi_valued: true, options: ['x', 'y'] })] },
      ],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).fields.get('tag')).toMatchObject({
      multiValued: true,
      options: ['x', 'y'],
      typeNames: ['a', 'b'],
    });
  });

  it.each([
    ['null', null],
    ['an empty object', {}],
    ['a schema without attributes', { concept_types: [{ type_name: 'a' }] }],
  ])('copes with %s', (_name, schema) => {
    const catalogue = buildFieldCatalogue(schema, { fieldName: null });
    expect(catalogue.fields.size).toBe(0);
    expect(catalogue.collisions).toEqual([]);
  });

  it('reports the subset field name, or null', () => {
    expect(music.subsetFieldName).toBeNull();
    expect(withSubset.subsetFieldName).toBe('domain');
    expect(buildFieldCatalogue(musicSchema, undefined).subsetFieldName).toBeNull();
  });

  it('reports no collisions for the music schema', () => {
    expect(music.collisions).toEqual([]);
    expect(withSubset.collisions).toEqual([]);
  });

  it('reports a field whose spelling is a reserved key', () => {
    const schema = {
      concept_types: [{ type_name: 'a', attributes: [attribute('Is A'), attribute('Has Wiki'), attribute('ok')] }],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).collisions).toEqual([
      { normalized: 'isa', names: ['Is A'] },
    ]);
  });

  it('reports a field named like a reserved key, by name or by label', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [attribute('kind', 'string', { label: 'Is A' }), attribute('finished')],
      }],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).collisions).toEqual([
      { normalized: 'isa', names: ['kind'] },
      { normalized: 'finished', names: ['finished'] },
    ]);
  });

  it('reports two fields with the same normalized spelling', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [attribute('birth_year', 'integer'), attribute('birthYear', 'integer'), attribute('other')],
      }],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).collisions).toEqual([
      { normalized: 'birthyear', names: ['birth_year', 'birthYear'] },
    ]);
  });

  it('reports a field whose label is another field name', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [attribute('born', 'integer', { label: 'Birth Year' }), attribute('birth_year', 'integer')],
      }],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).collisions).toEqual([
      { normalized: 'birthyear', names: ['born', 'birth_year'] },
    ]);
  });

  it('does not treat the subset field itself as clashing with the reserved domain key', () => {
    expect(withSubset.collisions).toEqual([]);
  });

  it('reports a domain field only when the subset field is another field', () => {
    const schema = {
      concept_types: [{ type_name: 'a', attributes: [attribute('domain')] }],
      base_attributes: [],
    };
    expect(buildFieldCatalogue(schema, { fieldName: null }).collisions).toEqual([]);
    expect(buildFieldCatalogue(schema, { fieldName: 'other' }).collisions).toEqual([
      { normalized: 'domain', names: ['domain'] },
    ]);
  });
});

describe('resolveKey', () => {
  it.each([
    'birth_year', 'birthYear', 'birth-year', 'Birth Year', 'birthyear', 'BIRTH_YEAR',
  ])('spelling %j resolves to birth_year', (spelling) => {
    const resolution = resolveKey(music, spelling);
    expect(resolution.kind).toBe('field');
    expect(fieldNames(resolution)).toEqual(['birth_year']);
    expect(resolution.short).toBe(false);
  });

  it('resolves a field by its label when the label does not normalise to the name', () => {
    expect(fieldNames(resolveKey(labelled, 'Year of Birth'))).toEqual(['born']);
    expect(fieldNames(resolveKey(labelled, 'year-of-birth'))).toEqual(['born']);
  });

  it.each([
    ['title', 'title'],
    ['Title', 'title'],
    ['description', 'description'],
    ['IS A', 'is a'],
    ['FINISHED', 'finished'],
    ['has', 'has'],
    ['wiki', 'wiki'],
  ])('reserved key %j', (spelling, name) => {
    expect(resolveKey(music, spelling)).toEqual({ kind: 'reserved', name });
  });

  it('resolves domain as reserved only when the schema has a subset field', () => {
    expect(resolveKey(music, 'domain')).toEqual({ kind: 'unknown' });
    expect(resolveKey(withSubset, 'domain')).toEqual({ kind: 'reserved', name: 'domain' });
    expect(resolveKey(withSubset, 'Domain')).toEqual({ kind: 'reserved', name: 'domain' });
  });

  it('lets a reserved key win over a field of the same normalized name', () => {
    const schema = {
      concept_types: [{ type_name: 'a', attributes: [attribute('is_a')] }],
      base_attributes: [],
    };
    const catalogue = buildFieldCatalogue(schema, { fieldName: null });
    expect(resolveKey(catalogue, 'is a')).toEqual({ kind: 'reserved', name: 'is a' });
  });

  it('resolves a short key to every field that has the word in its name', () => {
    const resolution = resolveKey(music, 'year');
    expect(resolution.kind).toBe('field');
    expect(resolution.short).toBe(true);
    expect(fieldNames(resolution)).toEqual([
      'birth_year', 'death_year', 'disbanded_year', 'formed_year', 'release_year',
    ]);
  });

  it('is case-insensitive for a short key, and matches whole words only', () => {
    expect(resolveKey(music, 'YEAR').short).toBe(true);
    expect(resolveKey(music, 'yea')).toEqual({ kind: 'unknown' });
    expect(resolveKey(music, 'ear')).toEqual({ kind: 'unknown' });
  });

  it('does not make a short key of a word that only one field has', () => {
    expect(resolveKey(music, 'place')).toEqual({ kind: 'unknown' });
    expect(resolveKey(music, 'real')).toEqual({ kind: 'unknown' });
  });

  it('prefers an exact field over a short key', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [attribute('year', 'integer'), attribute('birth_year', 'integer')],
      }],
      base_attributes: [],
    };
    const catalogue = buildFieldCatalogue(schema, { fieldName: null });
    const resolution = resolveKey(catalogue, 'year');
    expect(resolution).toMatchObject({ kind: 'field', short: false });
    expect(fieldNames(resolution)).toEqual(['year']);
  });

  it('resolves a field named domain as a field when the subset is not set', () => {
    const catalogue = buildFieldCatalogue(
      { ...subsetSchema, graph_subset_field: 'domain' },
      { fieldName: null },
    );
    expect(fieldNames(resolveKey(catalogue, 'domain'))).toEqual(['domain']);
    expect(fieldNames(resolveKey(catalogue, 'Domain'))).toEqual(['domain']);
  });

  it.each(['', '   ', '___', 'nonsense', 'birth year of'])('unknown key %j', (spelling) => {
    expect(resolveKey(music, spelling)).toEqual({ kind: 'unknown' });
  });
});

describe('the subset field', () => {
  it('is a normal field named domain, next to the reserved domain key', () => {
    expect(withSubset.fields.get('domain')).toMatchObject({
      multiValued: true,
      typeNames: ['musician', 'band'],
    });
    expect(resolveKey(withSubset, 'domain')).toEqual({ kind: 'reserved', name: 'domain' });
  });
});

describe('mergeSpacedKeys', () => {
  const merged = (text, catalogue = music) => mergeSpacedKeys(parseQuery(text), catalogue)
    .map((term) => [term.key, term.values.map((value) => value.text ?? value.op), term.raw]);

  it('joins the words before a colon into a known key', () => {
    expect(merged('miles birth year:1924')).toEqual([
      [null, ['miles'], 'miles'],
      ['birth year', ['1924'], 'birth year:1924'],
    ]);
  });

  it('joins words of a three-word key, longest first', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [
          attribute('year', 'integer'), attribute('known_year', 'integer'), attribute('last_known_year', 'integer'),
        ],
      }],
      base_attributes: [],
    };
    const catalogue = buildFieldCatalogue(schema, { fieldName: null });
    expect(merged('x last known year:2000', catalogue).map(([key]) => key)).toEqual([null, 'last known year']);
    expect(merged('x known year:2000', catalogue).map(([key]) => key)).toEqual([null, 'known year']);
    expect(merged('x lost year:2000', catalogue).map(([key]) => key)).toEqual([null, null, 'year']);
  });

  it('prefers the longest key that is known', () => {
    // `birth year` is a field, `year` is a short key: both would resolve.
    expect(merged('birth year:1924').map(([key]) => key)).toEqual(['birth year']);
  });

  it.each([
    ['no key', 'miles davis'],
    ['a key that is already known', 'miles year:1924'],
    ['words that make no known key', 'foo bar:1'],
    ['a quoted key', 'birth "year":1'],
    ['a negated word before the key', '-birth year:1924'],
    ['a quoted word before the key', '"birth" is a:band'],
    ['a wildcard word before the key', 'birth* year:1'],
  ])('leaves %s as it is', (_name, text) => {
    const terms = parseQuery(text);
    const result = mergeSpacedKeys(terms, music);
    expect(result.map((term) => term.key)).toEqual(terms.map((term) => term.key));
  });

  it('keeps the negation and values of the key term', () => {
    const [, negatedWord, key] = mergeSpacedKeys(parseQuery('miles -birth year:>1900'), music);
    expect(negatedWord).toMatchObject({ key: null, negated: true });
    expect(key.key).toBe('year');
    const [term] = mergeSpacedKeys(parseQuery('birth year:>1900'), music);
    expect(term).toMatchObject({ key: 'birth year', negated: false, values: [{ op: '>', text: '1900' }] });
    const [negated] = mergeSpacedKeys(parseQuery('birth -year:>1900'), music);
    expect(negated).toMatchObject({ key: 'birth year', negated: true, values: [{ op: '>', text: '1900' }] });
  });

  it('merges only the words directly before the colon and keeps earlier words', () => {
    expect(merged('a b birth year:1 c')).toEqual([
      [null, ['a'], 'a'],
      [null, ['b'], 'b'],
      ['birth year', ['1'], 'birth year:1'],
      [null, ['c'], 'c'],
    ]);
  });

  it('does not mutate the input terms', () => {
    const terms = parseQuery('miles birth year:1924');
    const snapshot = JSON.stringify(terms);
    mergeSpacedKeys(terms, music);
    expect(JSON.stringify(terms)).toBe(snapshot);
  });
});

describe('canonicalizeTerms', () => {
  const written = (text, catalogue = music) => formatQuery(prepareQuery(text, catalogue));

  it.each([
    ['snake case stays', 'birth_year:1924', 'birth_year:1924'],
    ['camel case', 'birthYear:1924', 'birth_year:1924'],
    ['dashes', 'birth-year:1924', 'birth_year:1924'],
    ['title-cased spelling', 'Birth-Year:1924', 'birth_year:1924'],
    ['quoted title-cased spelling', '"Birth Year":1924', 'birth_year:1924'],
    ['spaced key', 'birth year:1924', 'birth_year:1924'],
    ['spaced key after a title word', 'miles birth year:1924', 'miles birth_year:1924'],
    ['reserved key is lowercased', 'IS A:band', 'is a:band'],
    ['negation is kept', '-Birth_Year:*', '-birth_year:*'],
    ['values are kept', 'birthyear:1920..1929,>2000', 'birth_year:1920..1929,>2000'],
    ['an unknown key stays as typed', 'Foo:1', 'Foo:1'],
    ['an unknown quoted key stays quoted', '"foo bar":1', '"foo bar":1'],
    ['a short key is written in plain spelling', 'Year:1924', 'year:1924'],
    ['bare words stay', 'miles "davis jr"', 'miles "davis jr"'],
  ])('%s', (_name, text, expected) => {
    expect(written(text)).toBe(expected);
  });

  it.each([
    ['label spelling', 'Year-of-Birth:1924', 'born:1924'],
    ['quoted label', '"Year of Birth":1924', 'born:1924'],
    ['spaced label', 'year of birth:1924', 'born:1924'],
  ])('writes a field by its label: %s', (_name, text, expected) => {
    expect(formatQuery(prepareQuery(text, labelled))).toBe(expected);
  });

  it.each([
    ['one key twice', 'is a:band is a:musician', 'is a:band,musician'],
    ['spelled differently', 'birth_year:1920 birthYear:1930', 'birth_year:1920,1930'],
    ['three times and between other terms', 'is a:band miles is a:song is a:genre', 'is a:band,song,genre miles'],
    ['a list and a value', 'is a:band,musician is a:song', 'is a:band,musician,song'],
    ['the same value twice', 'is a:band is a:band', 'is a:band'],
    ['a short key twice', 'year:1920 year:1930', 'year:1920,1930'],
    ['a range and a value', 'birth_year:1920..1929 birth_year:1950', 'birth_year:1920..1929,1950'],
  ])('folds %s into one comma list', (_name, text, expected) => {
    expect(written(text)).toBe(expected);
  });

  it('does not fold negated terms, or fold them into positive ones', () => {
    expect(written('-is a:band -is a:song')).toBe('-is a:band -is a:song');
    expect(written('is a:band -is a:song is a:musician')).toBe('is a:band,musician -is a:song');
  });

  it('does not fold bare words', () => {
    expect(written('miles miles')).toBe('miles miles');
  });

  it('does not fold different keys', () => {
    expect(written('birth_year:1920 death_year:1920')).toBe('birth_year:1920 death_year:1920');
  });

  it('keeps a positive term with no value apart from the list', () => {
    expect(written('is a: is a:band')).toBe('is a: is a:band');
  });

  it('updates raw of a rewritten term and leaves other terms untouched', () => {
    const input = parseQuery('"miles" birthYear:1920 Birth-Year:1930 death_year:"1950"');
    const terms = canonicalizeTerms(input, music);
    expect(terms.map((term) => term.raw)).toEqual(['"miles"', 'birth_year:1920,1930', 'death_year:"1950"']);
    expect(terms[0]).toBe(input[0]);
    expect(terms[2]).toBe(input[3]);
  });

  it('is idempotent', () => {
    const once = written('miles birth year:1920 Birth-Year:1930 -IS A:band "Release Year":>1990');
    expect(written(once)).toBe(once);
  });

  it('lowercases Domain: and folds it with domain: into one term', () => {
    expect(written('Domain:jazz domain:rock', withSubset)).toBe('domain:jazz,rock');
  });

  it('does not mutate the input terms', () => {
    const terms = parseQuery('Birth-Year:1920 birthYear:1930');
    const snapshot = JSON.stringify(terms);
    canonicalizeTerms(terms, music);
    expect(JSON.stringify(terms)).toBe(snapshot);
  });
});

describe('prepareQuery', () => {
  it('parses, merges spaced keys and canonicalizes', () => {
    expect(prepareQuery('miles birth year:1924 -Is A:band', music)).toMatchObject([
      { key: null, values: [{ text: 'miles' }] },
      { key: 'birth_year', keyQuoted: false, values: [{ op: 'eq', text: '1924' }] },
      { key: 'is a', negated: true, values: [{ text: 'band' }] },
    ]);
  });

  it('gives no terms for empty text', () => {
    expect(prepareQuery('', music)).toEqual([]);
  });
});
