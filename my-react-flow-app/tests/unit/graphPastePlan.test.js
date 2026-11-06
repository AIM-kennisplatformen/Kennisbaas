import { describe, expect, it } from 'vitest';

import {
  PASTE_CASCADE_PX,
  UNIDENTIFIED_TYPE,
  assignUniqueTitles,
  decidePasteMode,
  formatPasteCapacityMessage,
  formatPasteNotice,
  fragmentTopLeftForAnchor,
  getRevealViewport,
  planGraphPaste,
  remapWikiLinks,
} from '../../src/clipboard/graphPastePlan';

const SCHEMA = {
  concept_types: [
    {
      type_name: 'musician',
      attributes: [
        { name: 'instrument', value_type: 'string', multi_valued: false },
        { name: 'born', value_type: 'integer', multi_valued: false },
        { name: 'rating', value_type: 'double', multi_valued: false },
        { name: 'active', value_type: 'boolean', multi_valued: false },
        { name: 'debut', value_type: 'datetime', multi_valued: false },
        { name: 'era', value_type: 'string', multi_valued: false, options: ['bebop', 'cool'] },
        { name: 'subsets', value_type: 'string', multi_valued: true, options: ['team-a', 'team-b'] },
      ],
    },
    { type_name: 'genre', attributes: [] },
  ],
  arrow_types: [{
    type_name: 'generic_arrow',
    attributes: [
      { name: 'label_forward', value_type: 'string' },
      { name: 'label_backward', value_type: 'string' },
      { name: 'description', value_type: 'string' },
      { name: 'flipped_direction', value_type: 'boolean' },
      { name: 'weight', value_type: 'double' },
    ],
  }],
};
const NO_SUBSET = { fieldName: null, assignedValues: [] };

function link(targetId, target, displayText = null) {
  return {
    type: 'wiki-link', version: 1, target, targetId, displayText, entityType: null,
    direction: null, format: '', indent: 0,
    children: [{ type: 'text', version: 1, text: displayText || target, format: 0, style: '', mode: 'normal', detail: 0 }],
  };
}

function wiki(...nodes) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{ type: 'paragraph', version: 1, direction: null, format: '', indent: 0, children: nodes }],
    },
  };
}

function wikiLinks(state) {
  return state.root.children[0].children;
}

function payload(overrides = {}) {
  return {
    kind: 'kennisbaas.graph-fragment',
    version: 1,
    id: 'payload-1',
    source: { kbSlug: 'music', schemaName: 'music' },
    size: { width: 400, height: 100 },
    concepts: [
      {
        id: 'miles', type_name: 'musician', label: 'Miles Davis', description: 'Trumpet', x: 0, y: 0, has_wiki: true,
        attributes: { instrument: 'trumpet', subsets: ['team-a'] },
        wiki: wiki(link('jazz', 'Jazz'), link('outside', 'Bebop', 'the bebop era'), link('gone', 'Ghost')),
      },
      { id: 'jazz', type_name: 'genre', label: 'Jazz', description: '', x: 300, y: 40, has_wiki: false, attributes: {}, wiki: null },
    ],
    relations: [{
      id: 'miles-jazz', source: 'miles', target: 'jazz', type_name: 'generic_arrow',
      label_forward: 'plays', label_backward: 'played by', flipped_direction: true, description: 'd', attributes: { weight: 0.5 },
    }],
    ...overrides,
  };
}

function sequentialIds() {
  let next = 0;
  return () => {
    next += 1;
    return `new-${next}`;
  };
}

function plan(overrides = {}) {
  return planGraphPaste({
    payload: payload(),
    mode: 'copy',
    schema: SCHEMA,
    graphSubset: NO_SUBSET,
    existingEntities: [
      { concept_uuid: 'miles', label: 'Miles Davis' },
      { concept_uuid: 'jazz', label: 'Jazz' },
      { concept_uuid: 'outside', label: 'Bebop' },
    ],
    topLeft: { x: 1000, y: 500 },
    createId: sequentialIds(),
    ...overrides,
  });
}

describe('planGraphPaste in copy mode', () => {
  it('creates records with new ids, placed relative to the top-left, ready for Y.js', () => {
    const result = plan();
    expect(result.conceptIds).toEqual(['new-1', 'new-2']);
    expect(result.edgeIds).toEqual(['new-3']);
    expect(result.entities[0]).toEqual({
      concept_uuid: 'new-1',
      type_name: 'musician',
      label: 'Miles Davis (copy)',
      description: 'Trumpet',
      position_x: 1000,
      position_y: 500,
      has_wiki: true,
      is_unplaced: false,
      instrument: 'trumpet',
      subsets: ['team-a'],
    });
    expect(result.entities[1]).toEqual(expect.objectContaining({
      concept_uuid: 'new-2', label: 'Jazz (copy)', position_x: 1300, position_y: 540, has_wiki: false,
    }));
    expect(result.edges).toEqual([{
      arrow_uuid: 'new-3',
      type_name: 'generic_arrow',
      source_concept_uuid: 'new-1',
      target_concept_uuid: 'new-2',
      label_forward: 'plays',
      label_backward: 'played by',
      flipped_direction: true,
      description: 'd',
      weight: 0.5,
    }]);
    expect(result.bounds).toEqual({ x: 1000, y: 500, width: 300 + 160, height: 40 + 80 });
    expect(result.idMap.get('miles')).toBe('new-1');
  });

  it('remaps wiki links inside the pasted set to the copy by id and title', () => {
    const [toJazz, toOutside, toGone] = wikiLinks(plan().wikis[0].state);
    expect(toJazz).toEqual(expect.objectContaining({ targetId: 'new-2', target: 'Jazz (copy)', displayText: null }));
    expect(toJazz.children[0].text).toBe('Jazz (copy)');
    expect(toOutside).toEqual(expect.objectContaining({ targetId: 'outside', target: 'Bebop', displayText: 'the bebop era' }));
    expect(toGone).toEqual(expect.objectContaining({ targetId: null, target: 'Ghost' }));
  });

  it('lists a wiki only for concepts that have one and never touches the payload', () => {
    const input = payload();
    const result = plan({ payload: input });
    expect(result.wikis.map(({ conceptId, keepExistingRoot }) => ({ conceptId, keepExistingRoot })))
      .toEqual([{ conceptId: 'new-1', keepExistingRoot: false }]);
    expect(wikiLinks(input.concepts[0].wiki)[0].targetId).toBe('jazz');
  });

  it('keeps titles that do not collide in the target knowledgebase', () => {
    const result = plan({ existingEntities: [] });
    expect(result.entities.map(({ label }) => label)).toEqual(['Miles Davis', 'Jazz']);
    expect(wikiLinks(result.wikis[0].state)[0].target).toBe('Jazz');
  });

  it('reports nothing lost when the target schema has every type and field', () => {
    expect(formatPasteNotice(plan().notices, 2)).toBeNull();
  });
});

describe('schema projection', () => {
  function project(attributes, { graphSubset = NO_SUBSET, mode = 'copy', typeName = 'musician', schema = SCHEMA } = {}) {
    const input = payload({
      concepts: [{ id: 'c', type_name: typeName, label: 'C', description: '', x: 0, y: 0, has_wiki: false, attributes, wiki: null }],
      relations: [],
    });
    return planGraphPaste({
      payload: input, mode, schema, graphSubset, existingEntities: [], topLeft: { x: 0, y: 0 }, createId: sequentialIds(),
    });
  }

  it.each([
    ['a string', { instrument: 'piano' }, { instrument: 'piano' }],
    ['a number into a string field', { instrument: 7 }, { instrument: '7' }],
    ['an integer', { born: 1926 }, { born: 1926 }],
    ['a numeric string into an integer field', { born: '1926' }, { born: 1926 }],
    ['a fractional number into an integer field', { born: 19.5 }, {}],
    ['an empty string into a number field', { rating: '' }, {}],
    ['a double', { rating: 4.5 }, { rating: 4.5 }],
    ['a boolean', { active: false }, { active: false }],
    ['a boolean string', { active: 'true' }, { active: true }],
    ['a parseable datetime', { debut: '1945-11-26T00:00:00Z' }, { debut: '1945-11-26T00:00:00Z' }],
    ['an unparseable datetime', { debut: 'yesterday-ish' }, {}],
    ['a bare number as a datetime', { debut: '1' }, {}],
    ['a month-name datetime', { debut: 'March 5' }, {}],
    ['a slash-separated datetime', { debut: '2020/03/05' }, {}],
    ['an RFC 1123 datetime', { debut: 'Thu, 05 Mar 2020 00:00:00 GMT' }, {}],
    ['an impossible calendar date', { debut: '2020-02-30' }, {}],
    ['hour 24', { debut: '2020-03-05T24:00' }, {}],
    ['a date-only ISO value', { debut: '2020-03-05' }, { debut: '2020-03-05' }],
    ['an ISO value with minutes', { debut: '2020-03-05T10:15' }, { debut: '2020-03-05T10:15' }],
    ['an ISO value with microseconds and a space', { debut: '2020-03-05 10:15:30.123456' }, { debut: '2020-03-05 10:15:30.123456' }],
    ['an ISO value with an offset', { debut: '2020-03-05T10:15:30+02:00' }, { debut: '2020-03-05T10:15:30+02:00' }],
    ['an offset that moves the UTC instant before year 1', { debut: '0001-01-01T00:00:00+01:00' }, {}],
    ['an offset that moves the UTC instant past year 9999', { debut: '9999-12-31T23:30:00-01:00' }, {}],
    ['the first storable instant', { debut: '0001-01-01T00:00:00Z' }, { debut: '0001-01-01T00:00:00Z' }],
    ['a year-one date without an offset', { debut: '0001-01-01' }, { debut: '0001-01-01' }],
    ['an unsafe integer', { born: 1e21 }, {}],
    ['an unsafe integer string', { born: '9007199254740993' }, {}],
    ['a padded integer string', { born: ' 12' }, {}],
    ['a decimal integer string', { born: '1.0' }, {}],
    ['a value outside the options', { era: 'fusion' }, {}],
    ['a value inside the options', { era: 'cool' }, { era: 'cool' }],
    ['a scalar into a multi-valued field', { subsets: 'team-b' }, { subsets: ['team-b'] }],
    ['a single-item array into a single-valued field', { instrument: ['bass'] }, { instrument: 'bass' }],
    ['a multi-item array into a single-valued field', { instrument: ['bass', 'drums'] }, {}],
    ['a null value', { instrument: null }, {}],
  ])('handles %s', (_name, attributes, expected) => {
    const { entities } = project(attributes);
    const projected = Object.fromEntries(Object.entries(entities[0]).filter(([key]) => (
      !['concept_uuid', 'type_name', 'label', 'description', 'position_x', 'position_y', 'has_wiki', 'is_unplaced'].includes(key)
    )));
    expect(projected).toEqual(expected);
  });

  it('drops fields the target type does not declare and reports them', () => {
    const { entities, notices } = project({ instrument: 'sax', bpm: 120, label_name: 'Blue Note' });
    expect(entities[0]).not.toHaveProperty('bpm');
    expect(notices.droppedFields).toEqual(['bpm', 'label_name']);
  });

  it('reports values that do not fit the target field, but not empty ones', () => {
    const { notices } = project({ era: 'fusion', born: 'nineteen', rating: '', instrument: null });
    expect(notices.droppedValues).toEqual(['era', 'born']);
  });

  it('turns a concept of a missing type into an unidentified concept without attributes', () => {
    const { entities, notices } = project({ instrument: 'sax' }, { typeName: 'album' });
    expect(entities[0].type_name).toBe(UNIDENTIFIED_TYPE);
    expect(entities[0]).not.toHaveProperty('instrument');
    expect(notices.missingConceptTypes).toEqual([{ typeName: 'album', count: 1 }]);
    expect(notices.droppedFields).toEqual([]);
  });

  it('keeps an unidentified concept unidentified without reporting a missing type', () => {
    const { entities, notices } = project({}, { typeName: UNIDENTIFIED_TYPE });
    expect(entities[0].type_name).toBe(UNIDENTIFIED_TYPE);
    expect(notices.missingConceptTypes).toEqual([]);
  });

  describe('subset field', () => {
    const teamA = { fieldName: 'subsets', assignedValues: ['team-a'] };
    const teamsAB = { fieldName: 'subsets', assignedValues: ['team-a', 'team-b'] };

    it('keeps only subset values the user may assign', () => {
      const schema = structuredClone(SCHEMA);
      schema.concept_types[0].attributes.at(-1).options = ['team-a'];
      expect(project({ subsets: ['team-a', 'team-z'] }, { graphSubset: teamA, schema }).entities[0].subsets).toEqual(['team-a']);
    });

    it('applies the new-concept default when no value is left', () => {
      const schema = structuredClone(SCHEMA);
      schema.concept_types[0].attributes.at(-1).options = ['team-a'];
      expect(project({ subsets: ['team-z'] }, { graphSubset: teamA, schema }).entities[0].subsets).toEqual(['team-a']);
      expect(project({}, { graphSubset: teamsAB }).entities[0].subsets).toEqual([]);
    });

    it('does not tag unidentified concepts', () => {
      expect(project({}, { graphSubset: teamA, typeName: UNIDENTIFIED_TYPE }).entities[0]).not.toHaveProperty('subsets');
    });

    it('restores the original subset values of a cut concept unchanged', () => {
      const schema = structuredClone(SCHEMA);
      schema.concept_types[0].attributes.at(-1).options = ['team-a'];
      const { entities } = project({ subsets: ['team-a', 'team-z'] }, { graphSubset: teamA, schema, mode: 'restore' });
      expect(entities[0].subsets).toEqual(['team-a', 'team-z']);
    });
  });

  describe('relations', () => {
    function projectRelation(relation, schema = SCHEMA) {
      return planGraphPaste({
        payload: payload({ relations: [{ ...payload().relations[0], ...relation }] }),
        mode: 'copy', schema, graphSubset: NO_SUBSET, existingEntities: [], topLeft: { x: 0, y: 0 }, createId: sequentialIds(),
      });
    }

    it('uses the default relation type when the copied type is missing', () => {
      const { edges, notices } = projectRelation({ type_name: 'influenced_by' });
      expect(edges[0].type_name).toBe('generic_arrow');
      expect(notices.missingRelationTypes).toEqual(['influenced_by']);
    });

    it('gives an untyped relation the default type without reporting it', () => {
      const { edges, notices } = projectRelation({ type_name: '' });
      expect(edges[0].type_name).toBe('generic_arrow');
      expect(notices.missingRelationTypes).toEqual([]);
    });

    it('drops relations when the target has no single default relation type', () => {
      const schema = { ...SCHEMA, arrow_types: [] };
      const { edges, edgeIds, notices } = projectRelation({ type_name: 'influenced_by' }, schema);
      expect(edges).toEqual([]);
      expect(edgeIds).toEqual([]);
      expect(notices.droppedRelations).toBe(1);
    });

    it('drops undeclared relation fields', () => {
      const { edges, notices } = projectRelation({ attributes: { weight: 1, colour: 'red' } });
      expect(edges[0]).toEqual(expect.objectContaining({ weight: 1 }));
      expect(edges[0]).not.toHaveProperty('colour');
      expect(notices.droppedFields).toEqual(['colour']);
    });
  });
});

describe('planGraphPaste in restore mode', () => {
  const boundaryRelations = [
    { id: 'rock-jazz', source: 'outside', target: 'jazz', type_name: 'generic_arrow', label_forward: 'x', label_backward: '', flipped_direction: false, description: '', attributes: {} },
    { id: 'gone-jazz', source: 'deleted-meanwhile', target: 'jazz', type_name: 'generic_arrow', label_forward: 'y', label_backward: '', flipped_direction: false, description: '', attributes: {} },
  ];

  it('reuses the original ids and titles and restores boundary relations to surviving concepts', () => {
    const result = plan({
      mode: 'restore',
      existingEntities: [{ concept_uuid: 'outside', label: 'Bebop' }],
      boundaryRelations,
    });
    expect(result.conceptIds).toEqual(['miles', 'jazz']);
    expect(result.entities.map(({ label }) => label)).toEqual(['Miles Davis', 'Jazz']);
    expect(result.edgeIds).toEqual(['miles-jazz', 'rock-jazz']);
    expect(result.edges[1]).toEqual(expect.objectContaining({ source_concept_uuid: 'outside', target_concept_uuid: 'jazz' }));
    expect(result.wikis[0]).toEqual(expect.objectContaining({ conceptId: 'miles', keepExistingRoot: true }));
    expect(wikiLinks(result.wikis[0].state)[0]).toEqual(expect.objectContaining({ targetId: 'jazz', target: 'Jazz' }));
  });
});

describe('restore details', () => {
  it('keeps the original ids but suffixes a title someone reused meanwhile', () => {
    const result = plan({ mode: 'restore', existingEntities: [{ concept_uuid: 'new-jazz', label: 'Jazz' }] });
    expect(result.conceptIds).toEqual(['miles', 'jazz']);
    expect(result.entities.map(({ label }) => label)).toEqual(['Miles Davis', 'Jazz (copy)']);
    expect(result.retitled).toEqual([{ id: 'jazz', from: 'Jazz', to: 'Jazz (copy)' }]);
    expect(wikiLinks(result.wikis[0].state)[0]).toEqual(expect.objectContaining({ targetId: 'jazz', target: 'Jazz (copy)' }));
  });

  it('keeps the original creation times of restored concepts and relations, never of copies', () => {
    const createdAt = {
      concepts: { miles: '2020-01-01T00:00:00', jazz: 'not a date' },
      relations: { 'miles-jazz': '2021-06-01T12:00:00Z' },
    };
    const restored = plan({ mode: 'restore', existingEntities: [], createdAt });
    expect(restored.entities[0].created_at).toBe('2020-01-01T00:00:00');
    expect(restored.entities[1]).not.toHaveProperty('created_at');
    expect(restored.edges[0].created_at).toBe('2021-06-01T12:00:00Z');
    const copied = plan({ mode: 'copy', createdAt });
    expect(copied.entities[0]).not.toHaveProperty('created_at');
    expect(copied.edges[0]).not.toHaveProperty('created_at');
  });

  it('never throws on legacy boundary relations (self-loops, duplicate pairs, missing ends)', () => {
    const boundaryRelations = [
      { id: 'loop', source: 'jazz', target: 'jazz', type_name: 'generic_arrow', label_forward: '', label_backward: '', flipped_direction: false, description: '', attributes: {} },
      { id: 'twin-1', source: 'outside', target: 'jazz', type_name: 'generic_arrow', label_forward: '', label_backward: '', flipped_direction: false, description: '', attributes: {} },
      { id: 'twin-2', source: 'jazz', target: 'outside', type_name: 'generic_arrow', label_forward: '', label_backward: '', flipped_direction: false, description: '', attributes: {} },
      { id: 'void', source: 'nowhere', target: 'jazz', type_name: 'generic_arrow', label_forward: '', label_backward: '', flipped_direction: false, description: '', attributes: {} },
    ];
    expect(() => plan({ mode: 'restore', existingEntities: [{ concept_uuid: 'outside', label: 'Bebop' }], boundaryRelations })).not.toThrow();
  });
});

describe('planned bounds', () => {
  it('derive from the planned positions, not from the payload\u2019s claimed size', () => {
    const result = plan({ payload: payload({ size: { width: 900_000, height: 900_000 } }) });
    expect(result.bounds).toEqual({ x: 1000, y: 500, width: 300 + 160, height: 40 + 80 });
  });
});

describe('decidePasteMode', () => {
  const cutRecord = { payloadId: 'payload-1', kbSlug: 'music', consumed: false, boundaryRelations: [{ id: 'rock-jazz' }] };
  const free = { hasEntity: () => false, hasEdge: () => false };

  it.each([
    ['restores the first paste of a cut in the same knowledgebase', {}, 'restore'],
    ['copies without a cut record', { cutRecord: null }, 'copy'],
    ['copies another payload', { cutRecord: { ...cutRecord, payloadId: 'other' } }, 'copy'],
    ['copies into another knowledgebase', { kbSlug: 'culinary' }, 'copy'],
    ['copies after the cut was restored once', { cutRecord: { ...cutRecord, consumed: true } }, 'copy'],
    ['copies when a concept id is taken', { hasEntity: (id) => id === 'jazz' }, 'copy'],
    ['copies when a relation id is taken', { hasEdge: (id) => id === 'miles-jazz' }, 'copy'],
    ['copies when a boundary relation id is taken', { hasEdge: (id) => id === 'rock-jazz' }, 'copy'],
  ])('%s', (_name, overrides, expected) => {
    expect(decidePasteMode({ payload: payload(), cutRecord, kbSlug: 'music', ...free, ...overrides })).toBe(expected);
  });
});

describe('assignUniqueTitles', () => {
  it.each([
    ['keeps a free title', ['Jazz'], [], ['Jazz']],
    ['suffixes a collision', ['Jazz'], ['Jazz'], ['Jazz (copy)']],
    ['compares case-insensitively', ['Jazz'], ['jAZZ'], ['Jazz (copy)']],
    ['counts up past taken copies', ['Jazz'], ['Jazz', 'Jazz (copy)', 'jazz (copy 2)'], ['Jazz (copy 3)']],
    ['strips an existing copy suffix first', ['Jazz (copy)'], ['Jazz', 'Jazz (copy)'], ['Jazz (copy 2)']],
    ['strips a numbered copy suffix first', ['Jazz (copy 4)'], ['Jazz (copy 4)'], ['Jazz (copy)']],
    ['de-duplicates within one paste', ['Jazz', 'Jazz'], [], ['Jazz', 'Jazz (copy)']],
    ['leaves placeholders alone', ['????', ''], ['????', ''], ['????', '']],
  ])('%s', (_name, labels, existing, expected) => {
    expect(assignUniqueTitles(labels, existing)).toEqual(expected);
  });

  it('stays fast for thousands of identical titles', () => {
    const started = performance.now();
    const titles = assignUniqueTitles(Array.from({ length: 9_999 }, () => 'Jazz'), ['Jazz']);
    expect(performance.now() - started).toBeLessThan(500);
    expect(titles.at(-1)).toBe('Jazz (copy 9999)');
    expect(new Set(titles.map((title) => title.toLowerCase())).size).toBe(9_999);
  });
});

describe('remapWikiLinks', () => {
  it('keeps a custom display text and updates only the target', () => {
    const state = wiki(link('jazz', 'Jazz', 'the genre'));
    const [remapped] = wikiLinks(remapWikiLinks(state, {
      idMap: new Map([['jazz', 'new-jazz']]),
      titleByPayloadId: new Map([['jazz', 'Jazz (copy)']]),
      targetExists: () => false,
    }));
    expect(remapped).toEqual(expect.objectContaining({ targetId: 'new-jazz', target: 'Jazz (copy)', displayText: 'the genre' }));
    expect(remapped.children[0].text).toBe('the genre');
  });

  it('clears a display text that only repeated the old title', () => {
    const state = wiki(link('jazz', 'Jazz', 'Jazz'));
    const [remapped] = wikiLinks(remapWikiLinks(state, {
      idMap: new Map([['jazz', 'new-jazz']]),
      titleByPayloadId: new Map([['jazz', 'Jazz (copy)']]),
      targetExists: () => false,
    }));
    expect(remapped.displayText).toBeNull();
    expect(remapped.children[0].text).toBe('Jazz (copy)');
  });

  const textRun = (text, format = 0) => ({ type: 'text', version: 1, text, format, style: '', mode: 'normal', detail: 0 });
  const jazzToCopy = {
    idMap: new Map([['jazz', 'new-jazz']]),
    titleByPayloadId: new Map([['jazz', 'Jazz (copy)']]),
    targetExists: () => false,
  };

  it('replaces a title split over formatted runs with the new title as one run in the first run’s format', () => {
    const state = wiki({ ...link('jazz', 'Jazz'), children: [textRun('Ja', 2), textRun('zz', 1)] });
    const [remapped] = wikiLinks(remapWikiLinks(state, jazzToCopy));
    expect(remapped.children).toEqual([textRun('Jazz (copy)', 2)]);
  });

  it('leaves link text that is not the old title as it is', () => {
    const state = wiki({ ...link('jazz', 'Jazz'), children: [textRun('Jazzy')] });
    const [remapped] = wikiLinks(remapWikiLinks(state, jazzToCopy));
    expect(remapped).toEqual(expect.objectContaining({ targetId: 'new-jazz', target: 'Jazz (copy)' }));
    expect(remapped.children).toEqual([textRun('Jazzy')]);
  });

  it('leaves unresolved title-only links to the title fallback', () => {
    const state = wiki(link(null, 'Blues'));
    expect(wikiLinks(remapWikiLinks(state, { idMap: new Map(), titleByPayloadId: new Map(), targetExists: () => true })))
      .toEqual(wikiLinks(state));
  });
});

describe('placement', () => {
  it('centres the fragment on the anchor', () => {
    expect(fragmentTopLeftForAnchor({ size: { width: 400, height: 100 }, anchor: { x: 1000, y: 500 } }))
      .toEqual({ x: 800, y: 450 });
  });

  it('cascades repeated pastes by a fixed screen distance at any zoom', () => {
    expect(fragmentTopLeftForAnchor({ size: { width: 0, height: 0 }, anchor: { x: 0, y: 0 }, cascadeIndex: 2, zoom: 0.5 }))
      .toEqual({ x: (2 * PASTE_CASCADE_PX) / 0.5, y: (2 * PASTE_CASCADE_PX) / 0.5 });
  });
});

describe('getRevealViewport', () => {
  const area = { left: 400, top: 0, right: 1400, bottom: 800 };

  it('leaves the viewport alone when the pasted bounds are visible', () => {
    expect(getRevealViewport({ bounds: { x: 500, y: 100, width: 200, height: 100 }, viewport: { x: 0, y: 0, zoom: 1 }, area }))
      .toBeNull();
  });

  it('pans to centre bounds that are off-screen without zooming in', () => {
    expect(getRevealViewport({ bounds: { x: 3000, y: 3000, width: 100, height: 100 }, viewport: { x: 0, y: 0, zoom: 0.5 }, area }))
      .toEqual({ x: 900 - 3050 * 0.5, y: 400 - 3050 * 0.5, zoom: 0.5 });
  });

  it('never zooms beyond the canvas zoom limits', () => {
    const tiny = getRevealViewport({ bounds: { x: 0, y: 0, width: 1e9, height: 1e9 }, viewport: { x: 0, y: 0, zoom: 1 }, area, minZoom: 0.25, maxZoom: 2 });
    expect(tiny.zoom).toBe(0.25);
    const far = getRevealViewport({ bounds: { x: 5000, y: 5000, width: 10, height: 10 }, viewport: { x: 0, y: 0, zoom: 3 }, area, minZoom: 0.25, maxZoom: 2 });
    expect(far.zoom).toBe(2);
  });

  it('zooms out only as far as needed to fit large bounds', () => {
    const result = getRevealViewport({ bounds: { x: 0, y: 0, width: 1840, height: 100 }, viewport: { x: 0, y: 0, zoom: 1 }, area, padding: 40 });
    expect(result.zoom).toBeCloseTo(0.5);
    expect(result.x).toBeCloseTo(900 - 920 * 0.5);
  });
});

describe('messages', () => {
  it('summarises what a cross-knowledgebase paste left out', () => {
    expect(formatPasteNotice({
      missingConceptTypes: [{ typeName: 'Album', count: 2 }],
      droppedFields: ['bpm', 'label_name'],
      droppedValues: [],
      missingRelationTypes: [],
      droppedRelations: 0,
    }, 5)).toBe(
      `Pasted 5 concepts. Left out because this knowledgebase doesn't have them: type "Album" (2 concepts are now unidentified); fields "bpm", "label_name".`,
    );
  });

  it('names values that did not fit in a second sentence', () => {
    expect(formatPasteNotice({
      missingConceptTypes: [],
      droppedFields: [],
      droppedValues: ['era'],
      missingRelationTypes: [],
      droppedRelations: 0,
    }, 2)).toBe(`Pasted 2 concepts. Left out because they don't fit here: the value of "era".`);
    expect(formatPasteNotice({
      missingConceptTypes: [],
      droppedFields: ['bpm'],
      droppedValues: ['era', 'born'],
      missingRelationTypes: [],
      droppedRelations: 0,
    }, 1)).toBe(`Pasted 1 concept. Left out because this knowledgebase doesn't have them: field "bpm". Left out because they don't fit here: the values of "era", "born".`);
  });

  it('names relation types and dropped relations in singular and plural', () => {
    expect(formatPasteNotice({
      missingConceptTypes: [{ typeName: 'a', count: 1 }, { typeName: 'b', count: 2 }],
      droppedFields: ['bpm'],
      droppedValues: [],
      missingRelationTypes: ['influenced_by'],
      droppedRelations: 1,
    }, 1)).toBe(
      `Pasted 1 concept. Left out because this knowledgebase doesn't have them: types "a", "b" (3 concepts are now unidentified); field "bpm"; relation type "influenced_by"; 1 relation.`,
    );
  });

  it('explains a paste that exceeds the capacity', () => {
    expect(formatPasteCapacityMessage(12, 9)).toBe(
      `Pasting 12 concepts and 9 relations would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted.`,
    );
    expect(formatPasteCapacityMessage(1, 0)).toBe(
      `Pasting 1 concept would exceed this knowledgebase's limit of 10,000 nodes and edges combined. Nothing was pasted.`,
    );
  });
});
