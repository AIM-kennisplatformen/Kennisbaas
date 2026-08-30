import { atom } from 'jotai';
import { loadable } from 'jotai/utils';
import { getCurrentEntry, getStoredUserToken } from '../utils/authSession';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export const activeTeamSlugAtom = atom(null);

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
  const teamSlug = get(activeTeamSlugAtom);

  if (!teamSlug) {
    return {
      schema_name: null,
      concept_types: [],
      arrow_types: [],
      base_attributes: [],
    };
  }

  try {
    const token = getStoredUserToken();
    const currentEntry = getCurrentEntry(teamSlug);
    const teamQuery = currentEntry?.teamId
      ? `?team_id=${encodeURIComponent(currentEntry.teamId)}`
      : '';
    const res = await fetch(`${BACKEND_URL}/schema/knowledgebases/${encodeURIComponent(teamSlug)}/concept-types${teamQuery}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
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
 * Get the ordered node-card subtitle attributes declared by a concept type.
 * Missing metadata intentionally means no subtitle, preserving older schemas.
 */
export function getSubtitleAttributesFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return [];
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return Array.isArray(conceptType?.subtitle_attributes)
    ? conceptType.subtitle_attributes
    : [];
}

export function getGraphSubsetFromSchema(schema) {
  const fieldName = schema?.graph_subset_field || null;
  const context = schema?.graph_subset || null;
  return {
    fieldName,
    values: Array.isArray(context?.values) ? context.values : [],
    assignedValues: Array.isArray(context?.assigned_values) ? context.assigned_values : [],
  };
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

/**
 * Get the wiki_template markdown for a given type.
 * Returns the template string used to prefill a node's wiki content on
 * creation, or '' if the type declares no template (or is unknown).
 */
export function getWikiTemplateFromSchema(schema, typeName) {
  if (!schema || !typeName) {
    return '';
  }

  const conceptType = schema.concept_types?.find((type) => type.type_name === typeName);
  return conceptType?.wiki_template ?? '';
}

/**
 * Normalize wiki markdown for whitespace-insensitive comparison.
 * Strips zero-width characters, collapses all runs of whitespace to a single
 * space, and trims, so that a node whose wiki content still equals its
 * template (modulo whitespace) can be detected regardless of trailing/leading
 * blank lines.
 *
 * Zero-width chars (esp. U+200B, used by the concept wiki templates to seed
 * empty paragraphs that Lexical would otherwise drop on markdown import) are
 * NOT matched by \s nor removed by trim(), so they must be stripped explicitly
 * — otherwise a freshly-seeded, still-template node would not compare equal to
 * its template "modulo whitespace". Must stay in parity with normalizeMarkdown
 * in hocuspocus-server/src/lexical/wiki-serializer.js.
 */
export function normalizeWikiText(text) {
  if (typeof text !== 'string') {
    return '';
  }
  return text.replace(/[\u200B\u200C\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

export function getBaseAttributesFromSchema(schema) {
  if (!schema) {
    return [];
  }

  return schema.base_attributes || [];
}
