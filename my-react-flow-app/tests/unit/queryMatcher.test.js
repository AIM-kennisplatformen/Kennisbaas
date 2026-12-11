import { describe, expect, it } from 'vitest';
import { buildFieldCatalogue, prepareQuery } from '../../src/search/fieldCatalogue';
import { compileQuery, parseDatePeriod } from '../../src/search/matcher';
import { noSubset, sampleEntities, sampleSchema, sampleSubset } from '../fixtures/searchSampleKb';

const catalogue = buildFieldCatalogue(sampleSchema, sampleSubset);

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
    ['accents are ignored in the query', 'cafe', ['tacvba']],
    ['a quoted phrase is one phrase', '"miles davis"', ['miles']],
    ['words are separate terms and both must hold', 'the beat', ['beatles']],
    ['words in another order do not match as a phrase', '"davis miles"', []],
    ['negated bare word', '-davis -john -sade -bjork -the -kind -help -cafe', ['new']],
    ['title key with wildcard at the end', 'title:john*', ['trane']],
    ['title key with wildcard is a whole match', 'title:*blue', ['kob']],
    ['a wildcard in a bare word contains', 'k*d', ['kob']],
    ['wildcard in the middle', 'title:j*coltrane', ['trane']],
    ['regex characters are literal', 'help!', ['help']],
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
    ['label spelling of the key', '"birth year":1926', ['miles', 'trane']],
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
    ['negated value: none may match', '-birth_year:1926 type:musician', ['sade', 'bjork']],
    ['a type without the field never matches a positive comparison', 'disbanded_year:<2000', ['beatles']],
    ['a type without the field matches a negated comparison', '-birth_year:<2000 type:band', ['tacvba', 'beatles']],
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
    ['multi-valued negated: none may match', '-tags:modal type:song', ['help']],
    ['multi-valued exists', 'tags:*', ['kob', 'help']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it('treats an empty array and an empty string as no value', () => {
    const entities = [
      { concept_uuid: 'a', label: 'a', type_name: 'song', tags: [] },
      { concept_uuid: 'b', label: 'b', type_name: 'song', album: '' },
      { concept_uuid: 'c', label: 'c', type_name: 'song', album: 'x', tags: ['y'] },
    ];
    expect(matchIds('album:*', entities)).toEqual(['c']);
    expect(matchIds('tags:*', entities)).toEqual(['c']);
    expect(matchIds('-album:* type:song', entities)).toEqual(['a', 'b']);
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
    ['type', 'type:band', ['tacvba', 'beatles']],
    ['type, several', 'type:band,song', ['tacvba', 'beatles', 'kob', 'help']],
    ['type compares by normalized name', 'type:BAND', ['tacvba', 'beatles']],
    ['type untyped', 'type:untyped', ['new']],
    ['type by the technical name', 'type:unidentified_flying_concept', ['new']],
    ['negated type', '-type:musician -type:band -type:song', ['new']],
    ['type wildcard', 'type:m*', ['miles', 'trane', 'sade', 'bjork']],
    ['domain', 'domain:jazz', ['miles', 'trane']],
    ['domain value with accents and spaces', 'domain:"rock en espanol"', ['tacvba']],
    ['domain several', 'domain:pop,jazz', ['miles', 'trane', 'bjork', 'beatles']],
    ['domain by the field name', 'team_domain:rock', ['bjork', 'beatles']],
    ['domain negated', '-domain:jazz type:musician', ['sade', 'bjork']],
    ['domain: no value', '-domain:* type:musician', ['sade']],
    ['is:unfinished', 'is:unfinished', ['trane', 'sade', 'new']],
    ['is:finished', 'is:finished', ['miles', 'bjork', 'tacvba', 'beatles', 'kob', 'help']],
    ['is:finished negated is unfinished', '-is:finished', ['trane', 'sade', 'new']],
    ['is: both values hold for everything', 'is:finished,unfinished', ['miles', 'trane', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help', 'new']],
    ['has:wiki', 'has:wiki', ['miles', 'sade', 'bjork', 'tacvba', 'beatles', 'kob', 'help']],
    ['-has:wiki', '-has:wiki', ['trane', 'new']],
  ])('%s', (_name, text, expected) => {
    expect(matchIds(text)).toEqual(expected);
  });

  it('knows no domain when the schema has no subset field', () => {
    const bare = buildFieldCatalogue(sampleSchema, noSubset);
    const query = compile('domain:jazz', bare);
    expect(query.problems).toEqual([{ index: 0, reason: 'unknown-key' }]);
    expect(query.active).toBe(false);
  });

  it('finds the subset by the field spelling when the schema has no domain on the type', () => {
    expect(matchIds('domain:*')).toEqual(['miles', 'trane', 'bjork', 'tacvba', 'beatles']);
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
    ['unknown is value', 'is:happy', 'bad-value'],
    ['unknown has value', 'has:friends', 'bad-value'],
    ['wildcard for a number', 'birth_year:19*', 'bad-value'],
    ['key with nothing after the colon', 'birth_year:', 'no-value'],
    ['negated key with nothing after the colon', '-type:', 'no-value'],
  ])('%s', (_name, text, reason) => {
    const query = compile(text);
    expect(query.problems).toEqual([{ index: 0, reason }]);
    expect(query.active).toBe(false);
    expect(query.matches(sampleEntities[0])).toBe(true);
  });

  it('ignores the problem term and applies the rest', () => {
    const query = compile('type:band nonsense:1 birth_year:abc origin:liverpool');
    expect(query.problems).toEqual([
      { index: 1, reason: 'unknown-key' },
      { index: 2, reason: 'bad-value' },
    ]);
    expect(query.active).toBe(true);
    expect(sampleEntities.filter(query.matches).map((e) => e.concept_uuid)).toEqual(['beatles']);
  });

  it('a short key skips a field the value does not fit and uses the others', () => {
    // `year` is a short key over integer fields only here; a datetime-like value fits none of them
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
    ['different keys are and', 'type:musician birth_year:1926 domain:jazz', ['miles', 'trane']],
    ['negated terms all hold', '-type:band -type:song -birth_year:1926', ['sade', 'bjork', 'new']],
    ['same key twice is or (folded by prepareQuery)', 'type:band type:song', ['tacvba', 'beatles', 'kob', 'help']],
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
    const query = compile('number type:musician,band year:1950..1979');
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
