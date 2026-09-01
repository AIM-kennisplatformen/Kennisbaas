import { afterEach, describe, expect, it } from 'vitest';

import {
  clearKnowledgebaseAccessCache,
  getCachedKnowledgebaseAccess,
  setCachedKnowledgebaseAccess,
} from '../../src/utils/knowledgebaseAccessCache';
import { decodeJwtPayload, isUserTokenValid } from '../../src/utils/authSession';
import { getEntityColor, getPastelColor, getWikiLinkChipStyle } from '../../src/utils/colorUtils';
import {
  DEFAULT_SCHEMA_STYLE,
  getAttributesFromSchema,
  getGraphSubsetFromSchema,
  getStyleFromSchema,
  getWikiTemplateFromSchema,
  normalizeWikiText,
} from '../../src/store/schemaAtom';
import { formatShortcut, isMod } from '../../src/utils/platform';
import { updateNodePositions } from '../../src/utils/cytoscapeLayout';


afterEach(() => clearKnowledgebaseAccessCache());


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
    graph_subset: { assigned_values: ['DataOps'] },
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

  it('returns attributes, subset context, templates, and normalized wiki text', () => {
    expect(getAttributesFromSchema(schema, 'problem')).toEqual(schema.concept_types[0].attributes);
    expect(getGraphSubsetFromSchema(schema)).toEqual(expect.objectContaining({ fieldName: 'domain' }));
    expect(getWikiTemplateFromSchema(schema, 'problem')).toBe('# Problem');
    expect(normalizeWikiText('  # Title\r\n\r\n')).toBe('# Title');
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
