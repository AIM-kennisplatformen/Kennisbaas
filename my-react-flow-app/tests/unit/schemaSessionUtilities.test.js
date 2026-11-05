import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'jotai';

import {
  clearKnowledgebaseAccessCache,
  getCachedKnowledgebaseAccess,
  setCachedKnowledgebaseAccess,
} from '../../src/utils/knowledgebaseAccessCache';
import { decodeJwtPayload, isUserTokenValid } from '../../src/utils/authSession';
import { getEntityColor, getPastelColor, getWikiLinkChipStyle } from '../../src/utils/colorUtils';
import {
  DEFAULT_SCHEMA_STYLE,
  activeKnowledgebaseContextAtom,
  getAttributesFromSchema,
  getDefaultArrowTypeFromSchema,
  getGraphSubsetFromSchema,
  getSchemaContextIdentity,
  getStyleFromSchema,
  getWikiTemplateFromSchema,
  normalizeWikiText,
  schemaAtom,
  schemaLoadableAtom,
  schemaPresentationAtom,
  schemaReadinessAtom,
} from '../../src/store/schemaAtom';
import { formatShortcut, isMod } from '../../src/utils/platform';
import { updateNodePositions } from '../../src/utils/cytoscapeLayout';
import { entityAtomFamily, initializeEntitiesAtom, unfinishedNodesAtom } from '../../src/store/knowledgeGraphAtoms';


const subscriptions = [];

afterEach(() => {
  subscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearKnowledgebaseAccessCache();
});

function captureSchemaRequests() {
  const requests = [];
  vi.stubGlobal('fetch', (url, options) => new Promise((resolve, reject) => {
    requests.push({
      url,
      options,
      respond: (payload, status = 200) => resolve({
        ok: status >= 200 && status < 300,
        status,
        json: async () => structuredClone(payload),
      }),
      reject,
    });
  }));
  return requests;
}

function schemaPayload(assignedValues = ['DataOps']) {
  return {
    schema_name: 'demand',
    graph_subset_field: 'domain',
    graph_subset: {
      field_name: 'domain',
      values: [{ value_id: 'data', value: 'DataOps' }, { value_id: 'ai', value: 'AI' }],
      assigned_values: assignedValues,
    },
    concept_types: [{
      type_name: 'problem',
      display: { icon: 'P', color: '#123456', bg_color: '#abcdef' },
      subtitle_attributes: ['description'],
      attributes: [{ name: 'domain', options: assignedValues }],
    }, {
      type_name: 'technology',
      display: { icon: 'T', color: '#654321', bg_color: '#fedcba' },
      subtitle_attributes: ['description'],
      attributes: [{ name: 'description' }],
    }],
    arrow_types: [{ type_name: 'depends_on', attributes: [] }],
    base_attributes: [{ name: 'label', required: true }],
  };
}

function schemaStore(context) {
  const store = createStore();
  store.set(activeKnowledgebaseContextAtom, context);
  subscriptions.push(store.sub(schemaReadinessAtom, () => {}));
  return store;
}

async function resolvedSchema(store) {
  await vi.waitFor(() => expect(store.get(schemaLoadableAtom).state).toBe('hasData'));
  return store.get(schemaLoadableAtom).data;
}

describe('new relation types', () => {
  it.each(['generic_arrow', 'demand_arrow'])('uses the active schema arrow %s', (typeName) => {
    expect(getDefaultArrowTypeFromSchema({ arrow_types: [{ type_name: typeName }] })).toBe(typeName);
  });

  it.each([null, { arrow_types: [] }, { arrow_types: [{ type_name: 'a' }, { type_name: 'b' }] }])(
    'rejects unavailable or ambiguous relation schemas rather than inventing an arrow type',
    (schema) => {
      expect(() => getDefaultArrowTypeFromSchema(schema)).toThrow();
    },
  );
});


describe('per-user access cache', () => {
  it('never leaks one user cache into another user', () => {
    const groups = [{ team_id: 'team-a' }];
    setCachedKnowledgebaseAccess('user-a', groups);
    expect(getCachedKnowledgebaseAccess('user-a')).toEqual(groups);
    expect(getCachedKnowledgebaseAccess('user-b')).toBeNull();
  });
});


describe('auth token parsing', () => {
  it('rejects malformed tokens without throwing', () => {
    expect(decodeJwtPayload('not-a-token')).toBeNull();
    expect(isUserTokenValid('not-a-token')).toBe(false);
  });
});


describe('schema and color fallbacks', () => {
  const schema = {
    graph_subset_field: 'domain',
    graph_subset: { field_name: 'domain', values: [], assigned_values: ['DataOps'] },
    concept_types: [{
      type_name: 'problem',
      display: { icon: 'P', color: '#123456', bg_color: '#abcdef' },
      attributes: [{ name: 'domain', multi_valued: true }],
      wiki_template: '# Problem',
    }],
  };

  it('returns discovered style and safe defaults', () => {
    expect(getStyleFromSchema(schema, 'problem')).toEqual(schema.concept_types[0].display);
    expect(getStyleFromSchema(null, 'missing')).toBe(DEFAULT_SCHEMA_STYLE);
    expect(getEntityColor('problem', schema)).toBe('#123456');
    expect(getPastelColor('problem', schema)).toBe('#abcdef');
    expect(getWikiLinkChipStyle('problem', schema)).toEqual(expect.objectContaining({ color: expect.any(String) }));
  });

  it('does not treat missing projection metadata as unrestricted access', () => {
    expect(getGraphSubsetFromSchema(null)).toEqual({
      ready: false,
      fieldName: null,
      values: [],
      assignedValues: [],
    });
    expect(getGraphSubsetFromSchema({ graph_subset_field: null }).ready).toBe(false);
  });

  it('returns attributes, subset context, templates, and normalized wiki text', () => {
    expect(getAttributesFromSchema(schema, 'problem')).toEqual(schema.concept_types[0].attributes);
    expect(getGraphSubsetFromSchema(schema)).toEqual(expect.objectContaining({ fieldName: 'domain' }));
    expect(getWikiTemplateFromSchema(schema, 'problem')).toBe('# Problem');
    expect(normalizeWikiText('  # Title\r\n\r\n')).toBe('# Title');
  });
});

describe('schema request ownership', () => {
  it('is not ready without an active knowledgebase', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore(null);

    expect(await resolvedSchema(store)).toBeNull();
    expect(store.get(schemaReadinessAtom)).toEqual({ ready: false, contextIdentity: null });
    expect(store.get(schemaPresentationAtom)).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('rejects delayed old results during and after rapid team switches', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    const oldestRequest = store.get(schemaAtom);
    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    const middleRequest = store.get(schemaAtom);
    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-c' });

    expect(requests).toHaveLength(3);
    expect(store.get(schemaReadinessAtom).ready).toBe(false);
    requests[1].respond(schemaPayload(['AI']));
    await middleRequest;
    expect(store.get(schemaLoadableAtom).state).toBe('loading');
    expect(store.get(schemaReadinessAtom).ready).toBe(false);

    requests[2].respond(schemaPayload(['Governance']));
    const latest = await resolvedSchema(store);
    expect(latest.contextIdentity).toBe(getSchemaContextIdentity({ kbSlug: 'demand', teamId: 'team-c' }));
    expect(getGraphSubsetFromSchema(latest).assignedValues).toEqual(['Governance']);
    expect(store.get(schemaReadinessAtom).ready).toBe(true);

    requests[0].respond(schemaPayload(['DataOps']));
    await oldestRequest;
    expect(store.get(schemaLoadableAtom).data.contextIdentity).toBe(latest.contextIdentity);
    expect(getGraphSubsetFromSchema(store.get(schemaLoadableAtom).data).assignedValues).toEqual(['Governance']);
  });

  it('requests each team context again rather than caching by schema name or team', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload(['DataOps']));
    await resolvedSchema(store);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    requests[1].respond(schemaPayload(['AI']));
    await resolvedSchema(store);
    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-a' });

    expect(store.get(schemaReadinessAtom).ready).toBe(false);
    expect(requests).toHaveLength(3);
    expect(requests[2].url).toContain('/schema/knowledgebases/demand/concept-types?team_id=team-a');
    requests[2].respond(schemaPayload(['Updated assignment']));
    expect(getGraphSubsetFromSchema(await resolvedSchema(store)).assignedValues).toEqual(['Updated assignment']);
  });

  it('keeps destination knowledgebase metadata unavailable until its request resolves', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'source', teamId: 'team-a' });
    requests[0].respond(schemaPayload());
    await resolvedSchema(store);
    expect(store.get(schemaPresentationAtom)).not.toBeNull();

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'destination', teamId: 'team-a' });

    expect(store.get(schemaReadinessAtom)).toEqual({ ready: false, contextIdentity: null });
    expect(store.get(schemaPresentationAtom)).toBeNull();
    expect(requests[1].url).toContain('/schema/knowledgebases/destination/concept-types?team_id=team-a');
    requests[1].respond(schemaPayload(['AI']));
    const destination = await resolvedSchema(store);
    expect(store.get(schemaReadinessAtom)).toEqual({
      ready: true,
      contextIdentity: getSchemaContextIdentity({ kbSlug: 'destination', teamId: 'team-a' }),
    });
    expect(getGraphSubsetFromSchema(destination).assignedValues).toEqual(['AI']);
    expect(store.get(schemaPresentationAtom)).not.toBeNull();
  });

  it('is not ready after a failed metadata request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload());
    await resolvedSchema(store);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    requests[1].respond({}, 403);

    await vi.waitFor(() => expect(store.get(schemaLoadableAtom).state).toBe('hasError'));
    expect(store.get(schemaReadinessAtom)).toEqual({ ready: false, contextIdentity: null });
    expect(getGraphSubsetFromSchema(null).ready).toBe(false);
  });

  it('rejects a successful response that omits projection metadata', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond({ schema_name: 'demand', concept_types: [] });

    await vi.waitFor(() => expect(store.get(schemaLoadableAtom).state).toBe('hasError'));
    expect(store.get(schemaReadinessAtom).ready).toBe(false);
  });

  it('permits an unrestricted schema only when its no-subset metadata is explicit', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'music', teamId: null });
    requests[0].respond({
      schema_name: 'music',
      graph_subset_field: null,
      graph_subset: { field_name: null, values: [], assigned_values: [] },
      concept_types: [],
    });

    const schema = await resolvedSchema(store);
    expect(getGraphSubsetFromSchema(schema)).toEqual({ ready: true, fieldName: null, values: [], assignedValues: [] });
    expect(store.get(schemaReadinessAtom).ready).toBe(true);
    expect(requests[0].url).not.toContain('?team_id=');
  });

  it('does not reuse admin-wide assignments while a restricted team is loading', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: null });
    requests[0].respond(schemaPayload(['DataOps', 'AI']));
    await resolvedSchema(store);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-a' });

    expect(store.get(schemaLoadableAtom).state).toBe('loading');
    expect(store.get(schemaReadinessAtom).ready).toBe(false);
    requests[1].respond(schemaPayload(['DataOps']));
    expect(getGraphSubsetFromSchema(await resolvedSchema(store)).assignedValues).toEqual(['DataOps']);
  });

  it('retains the whole concept definition array when every definition is unchanged', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload());
    const first = await resolvedSchema(store);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    requests[1].respond(schemaPayload());
    const second = await resolvedSchema(store);

    expect(second.concept_types).toBe(first.concept_types);
    expect(second.graph_subset).not.toBe(first.graph_subset);
  });

  it('retains unchanged style, subtitle, and type definitions but not team-specific options', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload(['DataOps']));
    const first = await resolvedSchema(store);
    const presentation = store.get(schemaPresentationAtom);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    expect(store.get(schemaPresentationAtom)).toBe(presentation);
    requests[1].respond(schemaPayload(['AI']));
    const second = await resolvedSchema(store);
    expect(store.get(schemaPresentationAtom)).toBe(presentation);

    expect(second.concept_types[0]).not.toBe(first.concept_types[0]);
    expect(second.concept_types[0].attributes[0].options).toEqual(['AI']);
    expect(second.concept_types[0].display).toBe(first.concept_types[0].display);
    expect(second.concept_types[0].subtitle_attributes).toBe(first.concept_types[0].subtitle_attributes);
    expect(second.concept_types[1]).toBe(first.concept_types[1]);
    expect(second.arrow_types).toBe(first.arrow_types);
    expect(second.base_attributes).toBe(first.base_attributes);
    expect(second.graph_subset).not.toBe(first.graph_subset);
    expect(second.graph_subset.assigned_values).toEqual(['AI']);
  });

  it('accepts changed definitions despite an unchanged schema name', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload());
    const first = await resolvedSchema(store);
    const firstPresentation = store.get(schemaPresentationAtom);
    const changed = schemaPayload(['AI']);
    changed.concept_types[1].display.color = '#000000';
    changed.concept_types[1].subtitle_attributes = ['domain'];

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    requests[1].respond(changed);
    const second = await resolvedSchema(store);
    expect(store.get(schemaPresentationAtom)).not.toBe(firstPresentation);

    expect(second.schema_name).toBe(first.schema_name);
    expect(second.concept_types[1].display).not.toBe(first.concept_types[1].display);
    expect(second.concept_types[1].display.color).toBe('#000000');
    expect(second.concept_types[1].subtitle_attributes).toEqual(['domain']);
    expect(second.concept_types[1].attributes).toBe(first.concept_types[1].attributes);
  });

  it('retains definition references within a store, not across stores', async () => {
    const requests = captureSchemaRequests();
    const firstStore = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    const secondStore = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    requests[0].respond(schemaPayload());
    requests[1].respond(schemaPayload());
    const first = await resolvedSchema(firstStore);
    const second = await resolvedSchema(secondStore);

    expect(second.concept_types).toEqual(first.concept_types);
    expect(second.concept_types).not.toBe(first.concept_types);
    expect(second.concept_types[0].display).not.toBe(first.concept_types[0].display);
  });

  it('retains unrelated unfinished records when one concept changes and refreshes its validation', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore({ kbSlug: 'demand', teamId: 'team-a' });
    store.set(initializeEntitiesAtom, { entities: [
      { concept_uuid: 'a', type_name: 'problem', label: 'A', domain: ['DataOps'], has_wiki: false },
      { concept_uuid: 'b', type_name: 'problem', label: 'B', domain: ['DataOps'], has_wiki: false },
    ] });
    requests[0].respond(schemaPayload(['DataOps']));
    await resolvedSchema(store);
    const before = store.get(unfinishedNodesAtom);

    store.set(entityAtomFamily('a'), { ...store.get(entityAtomFamily('a')), has_wiki: true });

    const after = store.get(unfinishedNodesAtom);
    expect(after.map(({ entity }) => entity.concept_uuid)).toEqual(['b']);
    expect(after[0]).toBe(before[1]);
  });

  it('hides unfinished entities while metadata is missing, loading, or assigned to no subsets', async () => {
    const requests = captureSchemaRequests();
    const store = schemaStore(null);
    store.set(initializeEntitiesAtom, { entities: [{ concept_uuid: 'problem-a', type_name: 'problem', label: '', domain: ['DataOps'] }] });

    expect(store.get(unfinishedNodesAtom)).toEqual([]);
    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-a' });
    expect(store.get(unfinishedNodesAtom)).toEqual([]);
    requests[0].respond(schemaPayload(['DataOps']));
    await resolvedSchema(store);
    expect(store.get(unfinishedNodesAtom).map(({ entity }) => entity.concept_uuid)).toEqual(['problem-a']);

    store.set(activeKnowledgebaseContextAtom, { kbSlug: 'demand', teamId: 'team-b' });
    requests[1].respond(schemaPayload([]));
    await resolvedSchema(store);
    expect(store.get(unfinishedNodesAtom)).toEqual([]);
  });
});


describe('platform and layout adapters', () => {
  it('formats the platform modifier and detects only its event flag', () => {
    expect(formatShortcut('K')).toMatch(/K$/);
    expect(isMod({ ctrlKey: true, metaKey: true })).toBe(true);
  });

  it('updates only positions returned by a layout', () => {
    const nodes = [
      { id: 'a', position: { x: 0, y: 0 } },
      { id: 'b', position: { x: 1, y: 1 } },
    ];
    expect(updateNodePositions(nodes, { a: { x: 5, y: 6 } })).toEqual([
      { id: 'a', position: { x: 5, y: 6 } },
      { id: 'b', position: { x: 1, y: 1 } },
    ]);
  });
});
