import { createEntityRecord, createEdgeRecord } from '../src/graph-records.js';

const attribute = (name, value_type = 'string', multi_valued = false) => ({ name, value_type, required: false, multi_valued });
export const graphSchema = {
  concept_types: [
    { type_name: 'person', attributes: [attribute('birth_year', 'integer'), attribute('tags', 'string', true)], wiki_template: '# Biography template' },
    { type_name: 'band', attributes: [attribute('formed_year', 'integer'), attribute('tags', 'string', true)] },
    { type_name: 'unidentified_flying_concept', attributes: [] },
  ],
  arrow_types: [{ type_name: 'generic_arrow', attributes: [
    { ...attribute('label_forward'), required: true, persisted_required: true },
    { ...attribute('label_backward'), required: true, persisted_required: true },
    { ...attribute('description'), persisted_required: true },
    { ...attribute('flipped_direction', 'boolean'), persisted_required: false },
    { ...attribute('code'), persisted_required: false },
    { ...attribute('tags', 'string', true), persisted_required: false },
  ] }],
  base_attributes: [
    { name: 'concept_uuid', value_type: 'string', required: true },
    { name: 'label', value_type: 'string', required: true },
    { name: 'description', value_type: 'string', required: true },
    { name: 'position_x', value_type: 'double', required: true },
    { name: 'position_y', value_type: 'double', required: true },
  ],
};

export const entityRecord = (flat) => createEntityRecord({ type_name: 'person', ...flat }, graphSchema);
export const edgeRecord = (flat) => createEdgeRecord({ type_name: 'generic_arrow', ...flat }, graphSchema);
export const schemaBackend = { async fetchConceptTemplates() { return graphSchema; } };
