import { atom } from 'jotai';
import { loadable } from 'jotai/utils';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export const DEFAULT_SCHEMA_STYLE = {
  icon: '🛸',
  color: '#607D8B',
  bg_color: '#ECEFF1',
};

// Async atom that fetches schema once.
export const schemaAtom = atom(async () => {
  try {
    const res = await fetch(`${BACKEND_URL}/schema/concept-types`);
    if (!res.ok) {
      throw new Error(`Schema fetch failed: ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    console.error('Failed to fetch schema:', err);
    throw err;
  }
});

export const schemaLoadableAtom = loadable(schemaAtom);

// Derived atoms for convenience.
export const conceptTypesAtom = atom((get) => {
  const schemaResult = get(schemaLoadableAtom);
  if (schemaResult.state !== 'hasData') {
    return [];
  }

  return schemaResult.data?.concept_types || [];
});

export const availableTypeNamesAtom = atom((get) => {
  const types = get(conceptTypesAtom);
  return types.map((type) => type.type_name);
});

export function getStyleFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return DEFAULT_SCHEMA_STYLE;
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return conceptType?.display || DEFAULT_SCHEMA_STYLE;
}

export function getAttributesFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return [];
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return conceptType?.attributes || [];
}

export function getBaseAttributesFromSchema(schema) {
  if (!schema) {
    return [];
  }

  return schema.base_attributes || [];
}
