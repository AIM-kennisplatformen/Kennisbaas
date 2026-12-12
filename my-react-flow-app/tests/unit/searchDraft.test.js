import { describe, expect, it } from 'vitest';
import { buildFieldCatalogue } from '../../src/search/fieldCatalogue';
import { parseQuery } from '../../src/search/queryLanguage';
import {
  draftText, problemText, readToken, settleDraft, termLabel, withTokenKey, withTokenValue, writeValue,
} from '../../src/utils/searchDraft';
import { sampleSchema } from '../fixtures/searchSampleKb';

const catalogue = buildFieldCatalogue(sampleSchema);

describe('settleDraft: finished key:value terms become chips, the rest stays text', () => {
  it('turns a term followed by a space into a chip', () => {
    expect(settleDraft([], 'is a:band ', catalogue)).toEqual({ chips: ['is a:band'], text: '' });
  });

  it('keeps the term being typed as text', () => {
    expect(settleDraft([], 'miles is a:band', catalogue)).toEqual({ chips: [], text: 'miles is a:band' });
  });

  it('leaves bare words in the text and keeps the cursor spot after them', () => {
    expect(settleDraft([], 'miles is a:band ', catalogue)).toEqual({ chips: ['is a:band'], text: 'miles ' });
  });

  it('joins the words before a spaced key and writes the field name', () => {
    expect(settleDraft([], 'miles birth year:1924 ', catalogue)).toEqual({ chips: ['birth_year:1924'], text: 'miles ' });
  });

  it('settles the spaced keys is a and has empty without splitting either term', () => {
    expect(settleDraft([], 'is a:band has empty:birth_year ', catalogue)).toEqual({
      chips: ['is a:band', 'has empty:birth_year'], text: '',
    });
    expect(readToken('is a:band has empty:bir')).toMatchObject({ kind: 'value', key: 'has empty', prefix: 'bir', head: 'is a:band ' });
    expect(readToken('-is a:ba')).toMatchObject({ kind: 'value', key: 'is a', negated: true, prefix: 'ba', head: '' });
  });

  it('folds a second term with the same key into the chip', () => {
    expect(settleDraft(['is a:band'], 'is a:musician ', catalogue)).toEqual({ chips: ['is a:band,musician'], text: '' });
  });

  it('does not make a chip of a key without a value', () => {
    expect(settleDraft([], 'is a: ', catalogue)).toEqual({ chips: [], text: 'is a: ' });
  });

  it('makes a chip of an unknown key too; the filter flags it later', () => {
    expect(settleDraft([], 'colour:red ', catalogue)).toEqual({ chips: ['colour:red'], text: '' });
  });

  it('is stable when settled again', () => {
    const once = settleDraft([], 'miles birth year:1924 is a:band mu', catalogue);
    expect(settleDraft(once.chips, once.text, catalogue)).toEqual(once);
  });
});

describe('draftText', () => {
  it('writes chips and text as one query', () => {
    expect(draftText(['is a:band', '-has:wiki'], 'miles')).toBe('is a:band -has:wiki miles');
    expect(draftText([], '')).toBe('');
  });
});

describe('readToken: what is being typed at the end of the text', () => {
  it('starts after a space or on empty text', () => {
    expect(readToken('')).toMatchObject({ kind: 'start', head: '' });
    expect(readToken('miles ')).toMatchObject({ kind: 'start', head: 'miles ' });
  });

  it('reads a word, with the text before it', () => {
    expect(readToken('miles bi')).toMatchObject({ kind: 'word', word: 'bi', head: 'miles ', negated: false });
    expect(readToken('-bi')).toMatchObject({ kind: 'word', word: 'bi', negated: true });
  });

  it('reads a key and the start of its value', () => {
    expect(readToken('is a:')).toMatchObject({ kind: 'value', key: 'is a', prefix: '', completed: '', head: '' });
    expect(readToken('miles -is a:ba')).toMatchObject({ kind: 'value', key: 'is a', negated: true, prefix: 'ba', head: 'miles ' });
  });

  it('keeps the values before the last comma apart from the one being typed', () => {
    expect(readToken('is a:band,mu')).toMatchObject({ completed: 'band,', prefix: 'mu' });
    expect(readToken('is a:band,song,mu')).toMatchObject({ completed: 'band,song,', prefix: 'mu' });
  });

  it('reads quoted keys and values with spaces in them', () => {
    expect(readToken('"birth year":19')).toMatchObject({ key: 'birth year', prefix: '19' });
    expect(readToken('birth_place:"New Or')).toMatchObject({ key: 'birth_place', prefix: 'New Or' });
    expect(readToken('miles birth_place:"New Or')).toMatchObject({ head: 'miles ', prefix: 'New Or' });
  });
});

describe('writing a suggestion into the token', () => {
  it('completes a key with a colon, keeping the negation', () => {
    expect(withTokenKey(readToken('miles -is'), 'is a')).toBe('miles -is a:');
    expect(withTokenKey(readToken('bi'), 'birth_year')).toBe('birth_year:');
  });

  it('completes the value being typed and keeps the earlier ones', () => {
    expect(withTokenValue(readToken('is a:ba'), 'band')).toBe('is a:band');
    expect(withTokenValue(readToken('miles -is a:band,mu'), 'musician')).toBe('miles -is a:band,musician');
  });

  it('writes a value without a key being typed as a term of the given key', () => {
    expect(withTokenValue(readToken('1926'), '1926', 'birth_year')).toBe('birth_year:1926');
  });
});

describe('writeValue: a typed word as the value of a term', () => {
  it('leaves a plain word alone and quotes one that the language would split', () => {
    expect(writeValue('jazz')).toBe('jazz');
    expect(writeValue('New Orleans')).toBe('"New Orleans"');
    expect(writeValue('a,b')).toBe('"a,b"');
  });
});

describe('termLabel: how a chip names its term', () => {
  const label = (text) => termLabel(parseQuery(text)[0], catalogue);

  it('names the key and the value', () => {
    expect(label('is a:musician')).toBe('is a: musician');
    expect(label('birth_year:1920..1929')).toBe('Birth Year: 1920..1929');
  });

  it('lists several values and marks a negated term', () => {
    expect(label('is a:band,musician')).toBe('is a: band, musician');
    expect(label('-has:wiki')).toBe('not has: wiki');
    expect(label('has:birth_year,birth_place')).toBe('has: Birth Year, Birth Place');
  });

  it('names has empty with the labels of its fields', () => {
    expect(label('has empty:birth_year')).toBe('has empty: Birth Year');
    expect(label('has empty:birth_year,wiki')).toBe('has empty: Birth Year, wiki');
    expect(label('-has empty:birth_year')).toBe('not has empty: Birth Year');
  });

  it('writes comparisons, wildcards and "has a value"', () => {
    expect(label('birth_year:>1900')).toBe('Birth Year: >1900');
    expect(label('birth_place:new*')).toBe('Birth Place: new*');
    expect(label('birth_year:*')).toBe('Birth Year: *');
  });

  it('says how many fields a short key stands for', () => {
    expect(label('year:1924')).toBe('year (5 fields): 1924');
  });

  it('shows a bare word as the title it searches', () => {
    expect(label('miles')).toBe('miles');
    expect(label('"miles davis"')).toBe('"miles davis"');
  });
});

describe('problemText: why a chip is flagged', () => {
  it('says it in words for each reason the matcher gives', () => {
    expect(problemText('unknown-key')).toBe('no such field');
    expect(problemText('bad-value')).toBe('value not understood');
    expect(problemText('no-value')).toBe('no value');
    expect(problemText('not-available')).toBe('not available yet');
  });
});
