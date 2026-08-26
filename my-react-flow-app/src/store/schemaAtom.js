import { atom } from 'jotai';
import { loadable } from 'jotai/utils';
import { getStoredUserToken } from '../utils/authSession';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export const activeTeamSlugAtom = atom(null);
export const activeKbSlugAtom = atom(null);

export const DEFAULT_SCHEMA_STYLE = {
  icon: '🛸',
  color: '#607D8B',
  bg_color: '#ECEFF1',
};

export const schemaCatalogAtom = atom(async () => {
  try {
    const res = await fetch(`${BACKEND_URL}/schema/catalog`);
    if (!res.ok) {
      throw new Error(`Schema catalog fetch failed: ${res.status}`);
    }

    const payload = await res.json();
    return payload.schemas || [];
  } catch (err) {
    console.error('Failed to fetch schema catalog:', err);
    throw err;
  }
});

export const schemaCatalogLoadableAtom = loadable(schemaCatalogAtom);

// Async atom that fetches the active team's schema.
export const schemaAtom = atom(async (get) => {
  const kbSlug = get(activeKbSlugAtom);
  const teamSlug = get(activeTeamSlugAtom);

  if (!kbSlug && !teamSlug) {
    return {
      schema_name: null,
      concept_types: [],
      arrow_types: [],
      base_attributes: [],
    };
  }

  try {
    const headers = {};
    const token = getStoredUserToken();
    if (kbSlug && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const path = kbSlug
      ? `/schema/knowledgebases/${encodeURIComponent(kbSlug)}/concept-types`
      : `/schema/teams/${encodeURIComponent(teamSlug)}/concept-types`;
    const res = await fetch(`${BACKEND_URL}${path}`, { headers });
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

/**
 * Get the form_attributes list for a given type.
 * Returns the ordered list of field names to show in the form,
 * or null if not specified (meaning: show all attributes).
 */
export function getFormAttributesFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return null;
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return conceptType?.form_attributes ?? null;
}

/**
 * Get the needed_attributes list for a given type.
 * Returns the list of field names that must be filled for the entity
 * to count as "finished", or null if not specified.
 */
export function getNeededAttributesFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return null;
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return conceptType?.needed_attributes ?? null;
}

export function getBaseAttributesFromSchema(schema) {
  if (!schema) {
    return [];
  }

  return schema.base_attributes || [];
}
