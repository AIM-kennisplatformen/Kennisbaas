import { describe, expect, it } from 'vitest';

import { formatQuery, parseQuery, writeQueryKey } from '../../src/search/queryLanguage';

const eq = (text, quoted = false) => ({ op: 'eq', text, quoted });
const word = (text, extra = {}) => ({
  key: null, keyQuoted: false, negated: false, values: [eq(text)], ...extra,
});
const keyed = (key, values, extra = {}) => ({
  key, keyQuoted: false, negated: false, values, ...extra,
});

describe('parseQuery bare words', () => {
  it.each([
    ['one word', 'miles', [word('miles')]],
    ['two words are two terms', 'miles davis', [word('miles'), word('davis')]],
    ['extra whitespace is ignored', '  miles \t davis  ', [word('miles'), word('davis')]],
    ['quoted phrase is one literal term', '"miles davis"', [
      word('miles davis', { values: [eq('miles davis', true)] }),
    ]],
    ['wildcard at the end', 'mil*', [word('mil*', { values: [{ op: 'wildcard', text: 'mil*' }] })]],
    ['wildcard at both ends', '*ile*', [word('*ile*', { values: [{ op: 'wildcard', text: '*ile*' }] })]],
    ['negated word', '-miles', [word('miles', { negated: true })]],
    ['negated phrase', '-"miles davis"', [
      word('miles davis', { negated: true, values: [eq('miles davis', true)] }),
    ]],
    ['hyphen inside a word is not a negation', 'jean-luc', [word('jean-luc')]],
    ['double dash negates a word that starts with a dash', '--x', [word('-x', { negated: true })]],
    ['comparison characters in a bare word stay text', '>5', [word('>5')]],
    ['a comma in a bare word stays text', 'a,b', [word('a,b')]],
  ])('%s', (_name, text, expected) => {
    expect(parseQuery(text)).toMatchObject(expected);
  });
});

describe('parseQuery key:value', () => {
  it.each([
    ['equals', 'birth_year:1924', [keyed('birth_year', [eq('1924')])]],
    ['quoted value keeps the space', 'birth_place:"New Orleans"', [
      keyed('birth_place', [eq('New Orleans', true)]),
    ]],
    ['wildcard at the end', 'birth_place:new*', [keyed('birth_place', [{ op: 'wildcard', text: 'new*' }])]],
    ['wildcard at the start', 'birth_place:*son', [keyed('birth_place', [{ op: 'wildcard', text: '*son' }])]],
    ['wildcard at both ends', 'birth_place:*orl*', [keyed('birth_place', [{ op: 'wildcard', text: '*orl*' }])]],
    ['lone star means exists', 'birth_year:*', [keyed('birth_year', [{ op: 'exists' }])]],
    ['greater than', 'birth_year:>1900', [keyed('birth_year', [{ op: '>', text: '1900' }])]],
    ['greater or equal', 'birth_year:>=1900', [keyed('birth_year', [{ op: '>=', text: '1900' }])]],
    ['less than', 'birth_year:<1900', [keyed('birth_year', [{ op: '<', text: '1900' }])]],
    ['less or equal', 'birth_year:<=1900', [keyed('birth_year', [{ op: '<=', text: '1900' }])]],
    ['comparison with a date', 'created:>=2024-05-01', [keyed('created', [{ op: '>=', text: '2024-05-01' }])]],
    ['range', 'birth_year:1920..1929', [keyed('birth_year', [{ op: 'range', from: '1920', to: '1929' }])]],
    ['range with decimals', 'rating:1.5..2.5', [keyed('rating', [{ op: 'range', from: '1.5', to: '2.5' }])]],
    ['range with dates', 'created:2020-01..2020-06', [
      keyed('created', [{ op: 'range', from: '2020-01', to: '2020-06' }]),
    ]],
    ['comma list', 'type:band,musician', [keyed('type', [eq('band'), eq('musician')])]],
    ['comma list mixing forms', 'birth_year:1924,1930..1939,>2000', [
      keyed('birth_year', [eq('1924'), { op: 'range', from: '1930', to: '1939' }, { op: '>', text: '2000' }]),
    ]],
    ['quotes protect a comma', 'title:"a,b",c', [keyed('title', [eq('a,b', true), eq('c')])]],
    ['quoted key', '"birth year":1924', [keyed('birth year', [eq('1924')], { keyQuoted: true })]],
    ['quoted key with a quoted value', '"birth place":"New Orleans"', [
      keyed('birth place', [eq('New Orleans', true)], { keyQuoted: true }),
    ]],
    ['negated key:value', '-type:band', [keyed('type', [eq('band')], { negated: true })]],
    ['negated exists', '-birth_year:*', [keyed('birth_year', [{ op: 'exists' }], { negated: true })]],
    ['colon inside the value stays in the value', 'time:10:30', [keyed('time', [eq('10:30')])]],
    ['comparison characters in quotes are literal', 'x:">5"', [keyed('x', [eq('>5', true)])]],
    ['star in quotes is literal', 'x:"a*"', [keyed('x', [eq('a*', true)])]],
    ['range in quotes is literal', 'x:"1..5"', [keyed('x', [eq('1..5', true)])]],
    ['key is kept as typed', 'Birth-Year:1924', [keyed('Birth-Year', [eq('1924')])]],
    ['mixed terms', 'miles type:musician -birth_year:>1930', [
      word('miles'),
      keyed('type', [eq('musician')]),
      keyed('birth_year', [{ op: '>', text: '1930' }], { negated: true }),
    ]],
    ['the words of a spaced key stay separate terms', 'miles birth year:1924', [
      word('miles'), word('birth'), keyed('year', [eq('1924')]),
    ]],
    ['is a keeps its space', 'is a:band', [keyed('is a', [eq('band')])]],
    ['has empty keeps its space', 'has empty:birth_year', [keyed('has empty', [eq('birth_year')])]],
    ['has empty with tab and capitals', 'Has\tEmpty:birth_year', [keyed('Has\tEmpty', [eq('birth_year')])]],
    ['negated has empty with a list', '-has empty:birth_year,wiki', [
      keyed('has empty', [eq('birth_year'), eq('wiki')], { negated: true }),
    ]],
    ['has empty beside other terms', 'is a:band has empty:origin miles', [
      keyed('is a', [eq('band')]), keyed('has empty', [eq('origin')]), word('miles'),
    ]],
    ['has empty without a colon stays two words', 'has empty', [word('has'), word('empty')]],
    ['has no is no longer kept together: no starts a new term', 'has:no birth_year', [
      keyed('has', [eq('no')]), word('birth_year'),
    ]],
  ])('%s', (_name, text, expected) => {
    expect(parseQuery(text)).toMatchObject(expected);
  });
});

describe('parseQuery malformed input', () => {
  it.each([
    ['empty text', '', []],
    ['only whitespace', '   ', []],
    ['a lone dash is dropped', '-', []],
    ['a lone dash between words is dropped', 'a - b', [word('a'), word('b')]],
    ['a dash before a space is dropped', '- miles', [word('miles')]],
    ['an empty phrase is dropped', '""', []],
    ['an unclosed quote runs to the end', '"miles dav', [
      word('miles dav', { values: [eq('miles dav', true)] }),
    ]],
    ['an unclosed quote after a colon runs to the end', 'birth_place:"New Or', [
      keyed('birth_place', [eq('New Or', true)]),
    ]],
    ['an unclosed quote swallows later terms', 'a:"b c:d', [keyed('a', [eq('b c:d', true)])]],
    ['key with nothing after the colon', 'birth_year:', [keyed('birth_year', [])]],
    ['negated key with nothing after the colon', '-birth_year:', [keyed('birth_year', [], { negated: true })]],
    ['a space after the colon ends the term', 'birth_year: 1924', [keyed('birth_year', []), word('1924')]],
    ['only commas', 'type:,,', [keyed('type', [])]],
    ['a trailing comma is ignored', 'type:band,', [keyed('type', [eq('band')])]],
    ['a comparison without a value is dropped', 'birth_year:>', [keyed('birth_year', [])]],
    ['a leading colon is part of the word', ':foo', [word(':foo')]],
    ['a one-sided range is plain text', 'x:..5', [keyed('x', [eq('..5')])]],
  ])('%s', (_name, text, expected) => {
    expect(parseQuery(text)).toMatchObject(expected);
    expect(parseQuery(text)).toHaveLength(expected.length);
  });
});

describe('parseQuery raw', () => {
  it('holds the source slice of each term', () => {
    expect(parseQuery('miles  -type:band,musician "a b" c:"x y"').map((term) => term.raw))
      .toEqual(['miles', '-type:band,musician', '"a b"', 'c:"x y"']);
  });

  it('runs to the end of the text for an unclosed quote', () => {
    expect(parseQuery('a "b c').map((term) => term.raw)).toEqual(['a', '"b c']);
  });
});

describe('formatQuery', () => {
  it.each([
    ['empty', '', ''],
    ['one word', 'miles', 'miles'],
    ['whitespace is normalised', '  miles   davis ', 'miles davis'],
    ['phrase', '"miles davis"', '"miles davis"'],
    ['quoted word stays quoted', '"miles"', '"miles"'],
    ['negated word', '-miles', '-miles'],
    ['negated phrase', '-"miles davis"', '-"miles davis"'],
    ['key:value', 'birth_year:1924', 'birth_year:1924'],
    ['quoted value', 'birth_place:"New Orleans"', 'birth_place:"New Orleans"'],
    ['quoted key', '"birth year":1924', '"birth year":1924'],
    ['wildcards', 'a:new* b:*son c:*orl*', 'a:new* b:*son c:*orl*'],
    ['exists', 'birth_year:*', 'birth_year:*'],
    ['negated exists', '-birth_year:*', '-birth_year:*'],
    ['comparisons', 'a:>1 b:>=2 c:<3 d:<=4', 'a:>1 b:>=2 c:<3 d:<=4'],
    ['range', 'birth_year:1920..1929', 'birth_year:1920..1929'],
    ['comma list', 'type:band,musician', 'type:band,musician'],
    ['quoted comma stays quoted', 'a:"x,y",z', 'a:"x,y",z'],
    ['a value with a colon is quoted', 'a:b:c', 'a:"b:c"'],
    ['a quoted range is not turned into a range', 'a:"1..5"', 'a:"1..5"'],
    ['a quoted dash word is not turned into a negation', '"-x"', '"-x"'],
    ['a quoted star is not turned into a wildcard', 'a:"x*"', 'a:"x*"'],
    ['a quoted comparison is not turned into a comparison', 'a:">5"', 'a:">5"'],
    ['has empty', 'has empty:birth_year', 'has empty:birth_year'],
    ['has empty is not quoted', '-has empty:a,b', '-has empty:a,b'],
    ['key with nothing after the colon', 'a:', 'a:'],
    ['negated key with nothing after the colon', '-a:', '-a:'],
    ['a lone dash is dropped', 'a - b', 'a b'],
    ['an unclosed quote is closed', '"miles dav', '"miles dav"'],
    ['an unclosed quote in a value is closed', 'a:"b c', 'a:"b c"'],
  ])('%s', (_name, text, expected) => {
    expect(formatQuery(parseQuery(text))).toBe(expected);
  });

  it('writes the reserved keys with a space unquoted and any other spaced key quoted', () => {
    expect(writeQueryKey('is a')).toBe('is a');
    expect(writeQueryKey('has empty')).toBe('has empty');
    expect(writeQueryKey('birth year')).toBe('"birth year"');
    expect(writeQueryKey('has empty', true)).toBe('"has empty"');
  });

  it('quotes a key or value that holds a space, comma, quote or colon, built by hand', () => {
    const terms = [
      { key: 'birth year', keyQuoted: false, negated: false, values: [eq('a b'), eq('c,d'), eq('e:f'), eq('g"h')], raw: '' },
      { key: null, keyQuoted: false, negated: true, values: [eq('x y')], raw: '' },
    ];
    expect(formatQuery(terms)).toBe('"birth year":"a b","c,d","e:f","gh" -"x y"');
  });

  it.each([
    'miles davis -type:band',
    '"miles davis" birth_place:"New Orleans" -"x y"',
    'a:b:c',
    'a:"1..5"',
    'a:..5',
    'a:>"x y"',
    'a:10:30..11:00',
    '--x',
    '"-x"',
    '"miles dav',
    'a:"b c:d',
    '- a: -b: c:, d:>',
    ':foo "":x',
    'a:x"y z"w,q',
    'type:band,musician,*',
    '-"birth year":1920..1929',
  ])('formatting twice gives the same text for %j', (text) => {
    const once = formatQuery(parseQuery(text));
    expect(formatQuery(parseQuery(once))).toBe(once);
  });

  it('keeps the meaning of the terms through a round trip', () => {
    const text = '-miles birth_place:"New Orleans",new* "birth year":1920..1929 a:>=5 b:*';
    const strip = (terms) => terms.map((term) => ({ ...term, raw: undefined }));
    expect(strip(parseQuery(formatQuery(parseQuery(text))))).toEqual(strip(parseQuery(text)));
  });
});
