import { describe, expect, it } from 'vitest';

import { buildFieldCatalogue, prepareQuery } from '../../src/search/fieldCatalogue';
import { findHiddenWithTitle } from '../../src/search/duplicateTitle';
import { subsetInitialValues, suggestedDomain, suggestedTypeName } from '../../src/search/prefill';
import { getGraphSubsetFromSchema } from '../../src/store/schemaAtom';

import musicSchema from '../fixtures/musicSchema.json';

const attribute = (name) => ({ name, label: name, value_type: 'string', required: false, multi_valued: true });

/** The music schema with a `domain` subset field on musicians and bands; the team is assigned Jazz and Rock. */
const subsetSchema = {
  ...musicSchema,
  graph_subset_field: 'domain',
  graph_subset: { field_name: 'domain', values: ['Jazz', 'Rock', 'Folk'], assigned_values: ['Jazz', 'Rock'] },
  concept_types: musicSchema.concept_types.map((type) => (
    ['musician', 'band'].includes(type.type_name)
      ? { ...type, attributes: [attribute('domain'), ...type.attributes] }
      : type
  )),
};
const subset = getGraphSubsetFromSchema(subsetSchema);
const catalogue = buildFieldCatalogue(subsetSchema);
const terms = (text) => prepareQuery(text, catalogue);
const typeNames = subsetSchema.concept_types.map((type) => type.type_name);

describe('suggestedTypeName', () => {
  it.each([
    ['one type', 'is a:band', 'band'],
    ['the spelling of a type', 'is a:Band', 'band'],
    ['a type beside other terms', 'is a:band birth_year:1926 miles', 'band'],
    ['a type beside a negated one', 'is a:band -is a:song', 'band'],
    ['two types', 'is a:band,song', null],
    ['two types in two terms', 'is a:band is a:song', null],
    ['a negated type', '-is a:band', null],
    ['a wildcard', 'is a:band*', null],
    ['any type', 'is a:*', null],
    ['a type the schema does not have', 'is a:planet', null],
    ['no type', 'birth_year:1926', null],
    ['no filter', '', null],
  ])('%s', (_name, text, expected) => {
    expect(suggestedTypeName(terms(text), typeNames)).toBe(expected);
  });
});

describe('suggestedDomain', () => {
  const assigned = subset.assignedValues;

  it.each([
    ['an assigned domain', 'domain:Rock', 'Rock'],
    ['the spelling of the domain', 'domain:rock', 'Rock'],
    ['a quoted domain', 'domain:"Rock"', 'Rock'],
    ['a domain the team is not assigned', 'domain:Folk', null],
    ['a domain that does not exist', 'domain:Opera', null],
    ['two domains', 'domain:Rock,Jazz', null],
    ['a negated domain', '-domain:Rock', null],
    ['a range', 'domain:Jazz..Rock', null],
    ['a wildcard', 'domain:Rock*', null],
    ['no domain', 'is a:band', null],
  ])('%s', (_name, text, expected) => {
    expect(suggestedDomain(terms(text), 'domain', assigned)).toBe(expected);
  });

  it('reads the subset field under its own name, whatever that name is', () => {
    const renamed = JSON.parse(JSON.stringify(subsetSchema).replaceAll('"domain"', '"team_domain"'));
    const renamedCatalogue = buildFieldCatalogue(renamed);
    const read = (text) => suggestedDomain(prepareQuery(text, renamedCatalogue), 'team_domain', assigned);
    expect(read('team_domain:Rock')).toBe('Rock');
    expect(read('"Team Domain":rock')).toBe('Rock');
    expect(read('domain:Rock')).toBeNull();
  });
});

describe('subsetInitialValues', () => {
  const values = (text, overrides = {}) => subsetInitialValues({
    schema: subsetSchema, typeName: 'band', graphSubset: subset, current: { type_name: 'unidentified_flying_concept' },
    filterTerms: terms(text), ...overrides,
  });

  it('writes the one assigned domain the filter asks for', () => {
    expect(values('domain:Rock')).toEqual({ domain: ['Rock'] });
  });

  it('writes nothing for a domain the team is not assigned', () => {
    expect(values('domain:Folk')).toEqual({ domain: [] });
  });

  it('writes nothing for a range or for other fields', () => {
    expect(values('domain:Jazz..Rock birth_year:1920..1929 is a:band')).toEqual({ domain: [] });
  });

  it('leaves the single domain of a team as it was', () => {
    const single = { ...subset, assignedValues: ['Jazz'] };
    expect(values('domain:Rock', { graphSubset: single })).toEqual({ domain: ['Jazz'] });
    expect(values('', { graphSubset: single })).toEqual({ domain: ['Jazz'] });
  });

  it('asks nothing of a type without the subset field', () => {
    expect(values('domain:Rock', { typeName: 'song' })).toEqual({});
  });

  it('keeps a domain the concept already has', () => {
    expect(values('domain:Rock', { current: { domain: ['Jazz'] } })).toEqual({});
  });

  it('asks nothing of a knowledge base without a subset', () => {
    expect(values('domain:Rock', { graphSubset: { fieldName: null, assignedValues: [] } })).toEqual({});
  });
});

describe('findHiddenWithTitle', () => {
  const entities = [
    { concept_uuid: 'a', label: 'Miles Davis' },
    { concept_uuid: 'b', label: 'John Coltrane' },
    { concept_uuid: 'c', label: '  The Beatles ' },
    { concept_uuid: 'd', label: 'The Beatles (2)' },
  ];
  const shown = new Set(['a', 'b']);

  it('finds a hidden concept with the same title, ignoring case and surrounding spaces', () => {
    expect(findHiddenWithTitle(entities, shown, ' the beatles', 'a')).toEqual({ id: 'c', title: 'The Beatles' });
  });

  it('ignores a concept that is shown', () => {
    expect(findHiddenWithTitle(entities, shown, 'MILES DAVIS', 'b')).toBeNull();
  });

  it('ignores the concept that is being renamed', () => {
    expect(findHiddenWithTitle(entities, new Set(['a']), 'John Coltrane', 'b')).toBeNull();
  });

  it('is not fooled by a title that only starts the same', () => {
    expect(findHiddenWithTitle(entities, shown, 'The Beatles (3)', 'a')).toBeNull();
  });

  it('finds nothing for an empty title', () => {
    const withBlank = [...entities, { concept_uuid: 'e', label: '' }, { concept_uuid: 'f' }];
    expect(findHiddenWithTitle(withBlank, shown, '   ', 'a')).toBeNull();
  });
});
