import { describe, expect, it } from 'vitest';
import { buildFieldCatalogue, prepareQuery } from '../../src/search/fieldCatalogue';
import { compileQuery } from '../../src/search/matcher';
import { fieldsHolding, suggestConcepts, suggestKeys, suggestValues } from '../../src/search/suggestions';
import { noSubset, sampleEntities, sampleSchema, sampleSubset } from '../fixtures/searchSampleKb';

const catalogue = buildFieldCatalogue(sampleSchema, sampleSubset);
const plain = buildFieldCatalogue(sampleSchema, noSubset);

const values = (key, draft = '', prefix = '', entities = sampleEntities, cat = catalogue) =>
  suggestValues(key, prepareQuery(draft, cat), entities, cat, sampleSchema, prefix);
const asPairs = (list) => list.map(({ text, count }) => [text, count]);

describe('suggestKeys', () => {
  it('starts with is a, domain, finished, has and then the fields', () => {
    const keys = suggestKeys(catalogue, '');
    expect(keys.slice(0, 4).map((k) => [k.key, k.kind])).toEqual([
      ['is a', 'reserved'], ['domain', 'reserved'], ['finished', 'reserved'], ['has', 'reserved'],
    ]);
    expect(keys.slice(4).every((k) => k.kind === 'field')).toBe(true);
    expect(keys.map((k) => k.key)).toEqual(expect.arrayContaining(['birth_year', 'formed_year', 'origin', 'team_domain']));
    expect(keys.map((k) => k.key)).not.toContain('title');
  });

  it('leaves out domain when the knowledge base has no subset field', () => {
    expect(suggestKeys(plain, '').map((k) => k.key).slice(0, 3)).toEqual(['is a', 'finished', 'has']);
    expect(suggestKeys(plain, '').map((k) => k.key)).not.toContain('domain');
  });

  it.each([
    ['name prefix', 'birth_y', 'birth_year'],
    ['a title-cased label prefix', 'Birth Y', 'birth_year'],
    ['a spelling with no separators', 'birthy', 'birth_year'],
    ['a word of the name', 'place', 'birth_place'],
    ['a typo', 'orgin', 'origin'],
    ['a reserved key', 'is', 'is a'],
    ['the reserved text key', 'titl', 'title'],
  ])('finds the key by %s', (_name, prefix, expected) => {
    expect(suggestKeys(catalogue, prefix).map((k) => k.key)).toContain(expected);
  });

  it('finds a key by a label that is not a respelling of its name, ahead of a key that matches by name', () => {
    const schema = {
      concept_types: [{
        type_name: 'a',
        attributes: [
          { name: 'born', label: 'Year of Birth', value_type: 'integer' },
          { name: 'year_of_balance', label: 'Year Of Balance', value_type: 'integer' },
        ],
      }],
      base_attributes: [],
    };
    const labelled = buildFieldCatalogue(schema, noSubset);
    expect(suggestKeys(labelled, 'Year of B').map((k) => k.key)).toEqual(['born', 'year_of_balance']);
  });

  it('puts prefix matches before fuzzy ones', () => {
    const keys = suggestKeys(catalogue, 'orig').map((k) => k.key);
    expect(keys.slice(0, 3)).toEqual(['origin', 'origins', 'origin_region']);
    expect(keys.slice(3)).toContain('recording_location'); // fuzzy only
  });

  it('offers the short key with the number of fields', () => {
    const year = suggestKeys(catalogue, 'year').find((k) => k.key === 'year');
    expect(year).toMatchObject({ kind: 'field', fieldCount: 5 });
  });

  it('offers nothing for text that resembles no key', () => {
    expect(suggestKeys(catalogue, 'qqqzzz')).toEqual([]);
  });
});

describe('suggestValues', () => {
  it('lists the values of a field with counts, most frequent first', () => {
    expect(asPairs(values('birth_year'))).toEqual([
      ['1926', 2], ['1965', 1],
      ['1920..1929', 2], ['1960..1969', 1],
    ]);
  });

  it('marks values and ranges', () => {
    expect(values('birth_year').map((v) => v.kind)).toEqual(['value', 'value', 'range', 'range']);
  });

  it('breaks ties alphabetically', () => {
    expect(asPairs(values('origin'))).toEqual([['Liverpool', 1], ['"Mexico City"', 1]]);
    expect(values('birth_place').map((v) => v.label)).toEqual(['East St. Louis', 'Hamlet', 'Reykjavík']);
  });

  it('writes a value that needs quotes in quoted form', () => {
    expect(values('origin').find((v) => v.label === 'Mexico City').text).toBe('"Mexico City"');
  });

  it('adds no ranges when all values fall into one decade', () => {
    const rows = sampleEntities.filter((e) => ['miles', 'trane'].includes(e.concept_uuid));
    expect(asPairs(values('birth_year', '', '', rows))).toEqual([['1926', 2]]);
  });

  it('counts the draft with the value added', () => {
    expect(asPairs(values('birth_year', 'is a:musician domain:jazz'))).toEqual([['1926', 2]]);
    expect(asPairs(values('birth_year', 'is a:musician domain:pop'))).toEqual([['1965', 1]]);
  });

  it('drops values the draft would leave empty', () => {
    expect(values('birth_year', 'is a:band')).toEqual([]);
    expect(values('birth_place', 'death_year:>1990').map((v) => v.label)).toEqual(['East St. Louis']);
  });

  it('counts other values of the same key as alternatives', () => {
    // Each count is what `is a:band,<value>` would match.
    expect(asPairs(values('is a', 'is a:band'))).toEqual([['musician', 6], ['song', 4], ['untyped', 3]]);
  });

  it('ignores a negated term of the same key as a restriction and keeps it', () => {
    expect(asPairs(values('is a', '-is a:musician'))).toEqual([['band', 2], ['song', 2], ['untyped', 1]]);
  });

  it('narrows by prefix, ignoring case and accents', () => {
    expect(asPairs(values('birth_place', '', 'REYK'))).toEqual([['Reykjavík', 1]]);
    expect(values('birth_place', '', 'reykjavik').map((v) => v.label)).toEqual(['Reykjavík']);
    expect(values('birth_place', '', 'zzz')).toEqual([]);
  });

  it('narrows numbers and ranges by text', () => {
    expect(values('birth_year', '', '192').map((v) => v.text)).toEqual(['1926', '1920..1929']);
  });

  it('offers type names with untyped for the concept without a type', () => {
    expect(asPairs(values('is a'))).toEqual([['musician', 4], ['band', 2], ['song', 2], ['untyped', 1]]);
  });

  it('offers the domains a team has, once per spelling', () => {
    expect(asPairs(values('domain'))).toEqual([['jazz', 2], ['pop', 2], ['rock', 2], ['"Rock en Español"', 1]]);
  });

  it('offers no domain values without a subset field', () => {
    expect(values('domain', '', '', sampleEntities, plain)).toEqual([]);
  });

  it('offers both finished values even when no concepts are shown', () => {
    expect(asPairs(values('finished'))).toEqual([['yes', 6], ['no', 3]]);
    expect(asPairs(values('finished', '', '', []))).toEqual([['no', 0], ['yes', 0]]);
  });

  it('offers both presence choices for every field, including fields without any value', () => {
    expect(asPairs(values('has', '', 'birth_year'))).toEqual([['no birth_year', 6], ['birth_year', 3]]);
    expect(asPairs(values('has', '', 'birth_year', []))).toEqual([['birth_year', 0], ['no birth_year', 0]]);
    expect(asPairs(values('has', '', 'wiki'))).toEqual([['wiki', 7], ['no wiki', 2]]);
  });

  it('offers true and false for booleans', () => {
    expect(asPairs(values('live'))).toEqual([['false', 1], ['true', 1]]);
  });

  it('expands multi-valued fields to their values', () => {
    expect(asPairs(values('tags'))).toEqual([['jazz', 1], ['modal', 1], ['pop', 1]]);
  });

  it('offers days and years for datetimes', () => {
    expect(asPairs(values('recorded_at'))).toEqual([
      ['1959-03-02', 1], ['1965-04-13', 1], ['1959', 1], ['1965', 1],
    ]);
    expect(values('recorded_at').filter((v) => v.kind === 'range').map((v) => v.text)).toEqual(['1959', '1965']);
  });

  it('offers doubles with ranges that include both ends', () => {
    const rated = [3, 10, 25].map((rating, i) => ({ concept_uuid: `r${i}`, label: `r${i}`, type_name: 'song', rating }));
    expect(asPairs(values('rating', '', '', rated))).toEqual([
      ['10', 1], ['25', 1], ['3', 1],
      ['0..10', 2], ['10..20', 1], ['20..30', 1],
    ]);
    // a range with both ends included holds the boundary value
    expect(compileQuery(prepareQuery('rating:0..10', catalogue), catalogue, sampleSchema).matches(rated[1])).toBe(true);
  });

  it('merges the values of every field of a short key', () => {
    expect(asPairs(values('year', '', '1965').filter((v) => v.kind === 'value'))).toEqual([['1965', 2]]);
  });

  it('offers nothing for an unknown key or a key that has no list', () => {
    expect(values('nonsense')).toEqual([]);
    expect(values('title')).toEqual([]);
    expect(values('wiki')).toEqual([]);
  });

  it('resolves spellings of the key', () => {
    expect(values('Birth Year')).toEqual(values('birth_year'));
    expect(values('birthyear')).toEqual(values('birth_year'));
  });

  it('every offered text, written back, gives its count', () => {
    for (const key of ['birth_year', 'origin', 'is a', 'domain', 'recorded_at', 'rating', 'tags', 'finished', 'has']) {
      for (const suggestion of values(key)) {
        const query = compileQuery(prepareQuery(`${key}:${suggestion.text}`, catalogue), catalogue, sampleSchema);
        expect(query.problems, `${key}:${suggestion.text}`).toEqual([]);
        expect(sampleEntities.filter(query.matches).length, `${key}:${suggestion.text}`).toBe(suggestion.count);
      }
    }
  });
});

describe('suggestConcepts', () => {
  it.each([
    ['an exact title', 'Sade', 'sade'],
    ['a prefix', 'mil', 'miles'],
    ['a different case', 'COLTRANE', 'trane'],
    ['an accentless spelling', 'bjork', 'bjork'],
    ['an accentless spelling of an accented title', 'cafe tacvba', 'tacvba'],
    ['a missing letter', 'beatls', 'beatles'],
  ])('finds a concept by %s', (_name, word, id) => {
    expect(suggestConcepts(word, sampleEntities).map((e) => e.concept_uuid)).toContain(id);
  });

  it('returns nothing for an empty word or a word that resembles nothing', () => {
    expect(suggestConcepts('', sampleEntities)).toEqual([]);
    expect(suggestConcepts('   ', sampleEntities)).toEqual([]);
    expect(suggestConcepts('qqqzzz', sampleEntities)).toEqual([]);
  });

  it('puts the best title first and honours the limit', () => {
    const ranked = [
      { concept_uuid: 'spread', label: 'Mostly Indifferent Lyrics, Even Songs' },
      { concept_uuid: 'exact', label: 'Miles' },
    ];
    expect(suggestConcepts('miles', ranked)[0].concept_uuid).toBe('exact');
    const many = Array.from({ length: 20 }, (_, i) => ({ concept_uuid: `m${i}`, label: `Miles ${i}` }));
    expect(suggestConcepts('miles', many)).toHaveLength(8);
    expect(suggestConcepts('miles', many, 3)).toHaveLength(3);
  });
});

describe('fieldsHolding', () => {
  const holding = (value) => fieldsHolding(value, sampleEntities, catalogue, sampleSchema).map(({ field, count }) => [field.name, count]);

  it.each([
    ['a number that fits several fields but only one holds', '1989', [['formed_year', 1]]],
    ['a number that is also a year of a datetime', '1965', [['birth_year', 1], ['recorded_at', 1], ['release_year', 1]]],
    ['a text', 'Liverpool', [['origin', 1]]],
    ['text without regard to case and accents', 'reykjavik', [['birth_place', 1]]],
    ['a value inside a multi-valued field', 'modal', [['tags', 1]]],
    ['a domain', 'jazz', [['team_domain', 2], ['tags', 1]]],
    ['a whole value only', 'Liver', []],
    ['a boolean word', 'true', [['live', 1]]],
    ['a year inside a datetime', '1959', [['recorded_at', 1], ['release_year', 1]]],
  ])('finds the fields that hold %s', (_name, value, expected) => {
    expect(holding(value)).toEqual(expected);
  });

  it('returns nothing for an empty value', () => {
    expect(holding('')).toEqual([]);
    expect(holding('  ')).toEqual([]);
  });

  it('puts the field with the most concepts first', () => {
    expect(holding('jazz')).toEqual([['team_domain', 2], ['tags', 1]]);
  });
});
