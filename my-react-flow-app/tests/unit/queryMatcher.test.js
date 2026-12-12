import { describe, expect, it } from 'vitest';
import { buildFieldCatalogue, prepareQuery } from '../../src/search/fieldCatalogue';
import { compileQuery, parseDatePeriod } from '../../src/search/matcher';
import { byId, sampleEntities, sampleSchema } from '../fixtures/searchSampleKb';

const catalogue = buildFieldCatalogue(sampleSchema);

const compile = (text, cat = catalogue) => compileQuery(prepareQuery(text, cat), cat, sampleSchema);
const matchIds = (text, entities = sampleEntities) => {
  const query = compile(text);
  return entities.filter((entity) => query.matches(entity)).map((entity) => entity.concept_uuid);
};

describe('compileQuery: titles and text', () => {
  it.each([
    ['a bare word is a title contains', 'davis', ['miles']],
    ['case is ignored', 'DAVIS', ['miles']],
    ['accents are ignored in the entity', 'bjork', ['bjork']],
    ['accents are ignored in the query', 'dávis', ['miles']],
    ['a quoted phrase is one phrase', '"miles davis"', ['miles']],
    ['words are separate terms', 'davis miles', ['miles']],
    ['both words must hold', 'john davis', []],
    ['words in another order do not match as a phrase', '"davis miles"', []],
    ['negated bare word', '-davis -john -sade -bjork -the -kind -help -cafe', ['new']],
    ['title key with wildcard at the end', 'title:john*', ['trane']],
    ['title key with wildcard is a whole match', 'title:*blue', ['kob']],
    ['title key with a leading wildcard is anchored at the end', 'title:*kind', []],
    ['a wildcard in a bare word contains', 'k*d', ['kob']],
    ['wildcard in the middle', 'title:j*coltrane', ['trane']],
    ['regex characters are literal', 'h.lp*', []],
    ['title: with a lone star matches any title', 'title:*', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['description key is a whole match', 'description:trumpet', []],
    ['description key with wildcards', 'description:*TRUMPET*', ['miles']],
    ['no description for exists', '-description:*', ['trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it('survives a regular expression metacharacter in a title query', () => {
    expect(matchIds('title:(a*')).toEqual([]);
  });
});

describe('compileQuery: field values', () => {
  it.each([
    ['equals an integer', 'birth_year:1926', ['miles', 'trane']],
    ['several values: any', 'birth_year:1926,1965', ['miles', 'trane', 'bjork']],
    ['greater than', 'birth_year:>1926', ['bjork']],
    ['greater or equal', 'birth_year:>=1926', ['miles', 'trane', 'bjork']],
    ['less than', 'birth_year:<1965', ['miles', 'trane']],
    ['less or equal', 'birth_year:<=1926', ['miles', 'trane']],
    ['range includes both ends', 'birth_year:1926..1965', ['miles', 'trane', 'bjork']],
    ['range written backwards', 'birth_year:1965..1926', ['miles', 'trane', 'bjork']],
    ['comparison and eq as alternatives', 'birth_year:<1930,1965', ['miles', 'trane', 'bjork']],
    ['exists', 'birth_year:*', ['miles', 'trane', 'bjork']],
    ['not exists also takes types without the field', '-birth_year:*', ['sade', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['negated value: none may match', '-birth_year:1926,1965 is a:musician', ['sade']],
    ['a type without the field matches a negated comparison', '-birth_year:<2000 is a:band', ['tacvba', 'beatles']],
    ['string equals ignores case and accents', 'birth_place:reykjavik', ['bjork']],
    ['string equals is whole value', 'birth_place:east', []],
    ['string wildcard at the end', 'birth_place:east*', ['miles']],
    ['string wildcard at both ends', 'origin:*city*', ['tacvba']],
    ['quoted value with a space', 'origin:"mexico city"', ['tacvba']],
    ['double equals', 'rating:4.5', ['kob']],
    ['double comparison', 'rating:>3', ['kob']],
    ['double range', 'rating:3..4', ['help']],
    ['two fields of different keys must both match', 'birth_year:1926 death_year:>1980', ['miles']],
    ['short key matches any of its fields', 'year:1965', ['bjork', 'help']],
    ['short key with a range', 'year:1989..1999', ['miles', 'tacvba']],
    ['multi-valued matches any value', 'tags:modal', ['kob']],
    ['multi-valued alternatives', 'tags:modal,pop', ['kob', 'help']],
    ['multi-valued negated: none may match', '-tags:modal is a:song', ['help']],
    ['multi-valued exists', 'tags:*', ['kob', 'help']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it('a type without the field never matches a positive comparison, even when an entity carries a stray value', () => {
    const stray = { ...byId('sade'), concept_uuid: 'stray', disbanded_year: 1990 };
    expect(matchIds('disbanded_year:<2000', [...sampleEntities, stray])).toEqual(['beatles']);
  });

  it('resolves a field by its label when the label does not normalise to the name', () => {
    const schema = structuredClone(sampleSchema);
    const musician = schema.concept_types.find((type) => type.type_name === 'musician');
    musician.attributes.find((attribute) => attribute.name === 'birth_year').label = 'Year of Birth';
    const labelled = buildFieldCatalogue(schema);
    const query = compileQuery(prepareQuery('"year of birth":1926', labelled), labelled, schema);
    expect(query.problems).toEqual([]);
    expect(sampleEntities.filter(query.matches).map((e) => e.concept_uuid)).toEqual(['miles', 'trane']);
  });

  it('treats an empty array and an empty string as no value', () => {
    const entities = [
      { concept_uuid: 'a', label: 'a', type_name: 'song', tags: [] },
      { concept_uuid: 'b', label: 'b', type_name: 'song', album: '' },
      { concept_uuid: 'c', label: 'c', type_name: 'song', album: 'x', tags: ['y'] },
    ];
    expect(matchIds('album:*', entities)).toEqual(['c']);
    expect(matchIds('tags:*', entities)).toEqual(['c']);
    expect(matchIds('has:album', entities)).toEqual(['c']);
    expect(matchIds('has:tags', entities)).toEqual(['c']);
    expect(matchIds('has empty:album', entities)).toEqual(['a', 'b']);
    expect(matchIds('has empty:tags', entities)).toEqual(['a', 'b']);
  });
});

describe('compileQuery: booleans', () => {
  it.each([
    ['true', 'live:true', ['help']],
    ['yes', 'live:yes', ['help']],
    ['false', 'live:false', ['kob']],
    ['no', 'live:NO', ['kob']],
    ['negated true leaves false and missing', '-live:true', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'new']],
    ['exists', 'live:*', ['kob', 'help']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });
});

describe('compileQuery: datetimes', () => {
  it.each([
    ['a year matches every moment in it', 'recorded_at:1959', ['kob']],
    ['another year', 'recorded_at:1960', []],
    ['a month', 'recorded_at:1959-03', ['kob']],
    ['the wrong month', 'recorded_at:1959-04', []],
    ['a day', 'recorded_at:1965-04-13', ['help']],
    ['the day before', 'recorded_at:1965-04-12', []],
    ['after a year means after the whole year', 'recorded_at:>1959', ['help']],
    ['at or after a year', 'recorded_at:>=1959', ['kob', 'help']],
    ['before a month means before its first moment', 'recorded_at:<1959-03', []],
    ['before a later month', 'recorded_at:<1959-04', ['kob']],
    ['at or before a year includes the whole year', 'recorded_at:<=1959', ['kob']],
    ['after a day', 'recorded_at:>1959-03-02', ['help']],
    ['range of years uses period bounds', 'recorded_at:1959..1965', ['kob', 'help']],
    ['range of months', 'recorded_at:1959-03..1959-12', ['kob']],
    ['exact timestamp', 'recorded_at:1959-03-02T10:00:00Z', ['kob']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it.each([
    ['1959', Date.UTC(1959, 0, 1), Date.UTC(1960, 0, 1)],
    ['1959-12', Date.UTC(1959, 11, 1), Date.UTC(1960, 0, 1)],
    ['1960-02-29', Date.UTC(1960, 1, 29), Date.UTC(1960, 2, 1)],
    ['0099', (() => { const d = new Date(0); d.setUTCFullYear(99, 0, 1); return d.getTime(); })(), (() => { const d = new Date(0); d.setUTCFullYear(100, 0, 1); return d.getTime(); })()],
  ])('parseDatePeriod(%s)', (text, start, end) => {
    expect(parseDatePeriod(text)).toEqual({ start, end });
  });

  it.each(['1959-13', '1959-02-30', 'abc', '19', '1959-1', ''])('parseDatePeriod rejects %s', (text) => {
    expect(parseDatePeriod(text)).toBeNull();
  });
});

describe('compileQuery: reserved keys', () => {
  it.each([
    ['is a', 'is a:band', ['tacvba', 'beatles']],
    ['is a, several', 'is a:band,song', ['tacvba', 'beatles', 'kob', 'help']],
    ['is a compares by normalized name', 'is a:BAND', ['tacvba', 'beatles']],
    ['is a untyped', 'is a:untyped', ['new']],
    ['is a by the technical name', 'is a:unidentified_flying_concept', ['new']],
    ['negated is a', '-is a:musician -is a:band -is a:song', ['new']],
    ['is a wildcard', 'is a:m*', ['miles', 'trane', 'sade', 'bjork']],
    ['finished:no', 'finished:no', ['trane', 'sade', 'new']],
    ['finished:yes', 'finished:yes', ['miles', 'bjork', 'tacvba', 'beatles', 'kob', 'help']],
    ['finished:yes negated is unfinished', '-finished:yes', ['trane', 'sade', 'new']],
    ['finished: both values hold for everything', 'finished:yes,no', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['has:wiki', 'has:wiki', ['miles', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help']],
    ['-has:wiki', '-has:wiki', ['trane', 'new']],
    ['has:birth_year', 'has:birth_year', ['miles', 'trane', 'bjork']],
    ['has:live includes both true and false', 'has:live', ['kob', 'help']],
    ['has: several values hold as alternatives', 'has:birth_year,wiki', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help']],
    ['has: a field by its label', 'has:"Birth Year"', ['miles', 'trane', 'bjork']],
    ['has: title holds for every concept with a title', 'has:title', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['has empty: a field the concept owns without a value', 'has empty:birth_year', ['sade']],
    ['has empty: a type without the field is not matched', 'has empty:birth_year is a:song', []],
    ['has empty: a field by its label', 'has empty:"Birth Year"', ['sade']],
    ['has empty: wiki holds for every concept', 'has empty:wiki', ['trane', 'new']],
    ['has empty: can be combined with a type', 'has empty:wiki is a:musician', ['trane']],
    ['has empty: several values hold as alternatives', 'has empty:birth_year,wiki', ['trane', 'sade', 'new']],
    ['has empty: a short key needs a type owning one of its fields', 'has empty:year', ['sade']],
    ['-has empty: matches everything but the concepts owning the field empty', '-has empty:birth_year', ['miles', 'trane', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['team_domain: the subset field, like any field', 'team_domain:jazz', ['miles', 'trane']],
    ['team_domain: value with accents and spaces', 'team_domain:"rock en espanol"', ['tacvba']],
    ['team_domain: several', 'team_domain:pop,jazz', ['miles', 'trane', 'bjork', 'beatles']],
    ['team_domain: by the field label', '"Team Domain":rock', ['bjork', 'beatles']],
    ['team_domain: negated', '-team_domain:jazz is a:musician', ['sade', 'bjork']],
    ['team_domain: no value', '-team_domain:* is a:musician', ['sade']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it('knows no domain key when no field is named domain', () => {
    const query = compile('domain:jazz');
    expect(query.problems).toEqual([{ index: 0, reason: 'unknown-key' }]);
    expect(query.active).toBe(false);
  });

  it('matches a field literally named domain like any other field', () => {
    const schema = structuredClone(sampleSchema);
    schema.concept_types.find((type) => type.type_name === 'band').attributes
      .push({ name: 'domain', label: 'Domain', value_type: 'string', multi_valued: true, required: false });
    const withDomain = buildFieldCatalogue(schema);
    const entities = [
      { concept_uuid: 'x', label: 'x', type_name: 'band', domain: ['Rock'] },
      { concept_uuid: 'y', label: 'y', type_name: 'musician', domain: ['Rock'] },
      { concept_uuid: 'z', label: 'z', type_name: 'band', domain: ['Jazz'] },
    ];
    const query = compileQuery(prepareQuery('Domain:rock', withDomain), withDomain, schema);
    expect(query.problems).toEqual([]);
    expect(entities.filter(query.matches).map((entity) => entity.concept_uuid)).toEqual(['x']);
  });

  it('matches a field only on the types that have it, the subset field included', () => {
    expect(matchIds('team_domain:*')).toEqual(['miles', 'trane', 'bjork', 'tacvba', 'beatles']);
  });

  it('keeps has empty from matching a musician that holds one of the fields of a short key', () => {
    const entities = [
      { concept_uuid: 'none', label: 'none', type_name: 'musician' },
      { concept_uuid: 'one', label: 'one', type_name: 'musician', death_year: 1990 },
      { concept_uuid: 'blank', label: 'blank', type_name: 'musician', birth_year: null, death_year: '' },
    ];
    expect(matchIds('has empty:year', entities)).toEqual(['none', 'blank']);
    expect(matchIds('has:year', entities)).toEqual(['one']);
  });

  it('no longer reads no as a prefix of a has value: has:no is a bad value of has', () => {
    expect(compile('has:no birth_year').problems).toEqual([{ index: 0, reason: 'bad-value' }]);
  });
});

describe('compileQuery: problem terms', () => {
  it.each([
    ['unknown key', 'nonsense:1', 'unknown-key'],
    ['unknown key with a space is unknown', '"birth years":1', 'unknown-key'],
    ['wiki is not available yet', 'wiki:hello', 'not-available'],
    ['wiki not available even negated', '-wiki:hello', 'not-available'],
    ['text for an integer', 'birth_year:abc', 'bad-value'],
    ['decimal for an integer', 'birth_year:1.5', 'bad-value'],
    ['text in a comparison', 'birth_year:>abc', 'bad-value'],
    ['text in a range', 'birth_year:1..x', 'bad-value'],
    ['text for a double', 'rating:abc', 'bad-value'],
    ['text for a datetime', 'recorded_at:last-year', 'bad-value'],
    ['a month 13', 'recorded_at:1959-13', 'bad-value'],
    ['text for a boolean', 'live:maybe', 'bad-value'],
    ['comparison for a boolean', 'live:>true', 'bad-value'],
    ['comparison for a string', 'origin:>5', 'bad-value'],
    ['range for a string', 'origin:a..z', 'bad-value'],
    ['unknown finished value', 'finished:happy', 'bad-value'],
    ['unknown has value', 'has:friends', 'bad-value'],
    ['unknown has empty value', 'has empty:friends', 'bad-value'],
    ['a has empty comparison', 'has empty:>5', 'bad-value'],
    ['wildcard for a number', 'birth_year:19*', 'bad-value'],
    ['key with nothing after the colon', 'birth_year:', 'no-value'],
    ['negated key with nothing after the colon', '-is a:', 'no-value'],
  ])('%s', (_name, text, reason) => {
    const query = compile(text);
    expect(query.problems).toEqual([{ index: 0, reason }]);
    expect(query.active).toBe(false);
    expect(query.matches(sampleEntities[0])).toBe(true);
  });

  it('ignores the problem term and applies the rest', () => {
    const query = compile('is a:band nonsense:1 birth_year:abc origin:liverpool');
    expect(query.problems).toEqual([
      { index: 1, reason: 'unknown-key' },
      { index: 2, reason: 'bad-value' },
    ]);
    expect(query.active).toBe(true);
    expect(sampleEntities.filter(query.matches).map((e) => e.concept_uuid)).toEqual(['beatles']);
  });

  it('a short key skips a field the value does not fit and uses the others', () => {
    // `birth` is a short key over the integer birth_year and the string birth_place; `hamlet` only fits the string
    const query = compile('birth:hamlet');
    expect(query.problems).toEqual([]);
    expect(sampleEntities.filter(query.matches).map((e) => e.concept_uuid)).toEqual(['trane']);
  });

  it('a short key whose value fits none of its fields is a bad value', () => {
    expect(compile('year:abc').problems).toEqual([{ index: 0, reason: 'bad-value' }]);
  });

  it('is inactive and matches everything for an empty query', () => {
    const query = compile('');
    expect(query).toMatchObject({ active: false, problems: [] });
    expect(sampleEntities.every(query.matches)).toBe(true);
  });
});

describe('compileQuery: combining terms', () => {
  it.each([
    ['different keys are and', 'is a:musician birth_year:1926 team_domain:jazz', ['miles', 'trane']],
    ['negated terms all hold', '-is a:band -is a:song -birth_year:1926', ['sade', 'bjork', 'new']],
    ['same key twice is or (folded by prepareQuery)', 'is a:band is a:song', ['tacvba', 'beatles', 'kob', 'help']],
    ['spaced key', 'john birth year:1926', ['trane']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });
});

describe('compileQuery: 10,000 concepts', () => {
  it('runs one three-term pass well under the bound', () => {
    const types = ['musician', 'band', 'song', 'genre', 'instrument'];
    const generated = Array.from({ length: 10_000 }, (_, i) => ({
      concept_uuid: `c${i}`,
      label: `Concept number ${i} of the generated map`,
      description: '',
      type_name: types[i % types.length],
      has_wiki: i % 3 === 0,
      birth_year: 1900 + (i % 100),
      formed_year: 1900 + (i % 100),
      release_year: 1900 + (i % 100),
      origin: i % 7 === 0 ? 'Liverpool' : 'Elsewhere',
      team_domain: [i % 2 ? 'jazz' : 'rock'],
    }));
    const query = compile('number is a:musician,band year:1950..1979');
    // warm up the engine once so the measurement is one steady pass
    generated.filter(query.matches);
    const start = performance.now();
    const found = generated.filter(query.matches);
    const elapsed = performance.now() - start;
    console.info(`[search] one pass over 10000 concepts, three terms: ${elapsed.toFixed(2)} ms (${found.length} matches)`);
    expect(found.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(200);
  });
});
