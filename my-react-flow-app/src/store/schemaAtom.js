import { atom } from 'jotai';
import { loadable, selectAtom } from 'jotai/utils';
import { getStoredUserToken } from '../utils/authSession';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';

export const activeKnowledgebaseContextAtom = atom(null);

export function getSchemaContextIdentity(context) {
  return context?.kbSlug ? JSON.stringify([context.kbSlug, context.teamId || null]) : null;
}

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

// Jotai invalidates the pending promise when its requested context changes.
export const schemaAtom = atom(async (get) => {
  const context = get(activeKnowledgebaseContextAtom);
  const contextIdentity = getSchemaContextIdentity(context);

  if (!contextIdentity) {
    return null;
  }

  try {
    const token = getStoredUserToken();
    const teamQuery = context.teamId
      ? `?team_id=${encodeURIComponent(context.teamId)}`
      : '';
    const res = await fetch(`${BACKEND_URL}/schema/knowledgebases/${encodeURIComponent(context.kbSlug)}/concept-types${teamQuery}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Schema fetch failed: ${res.status}`);
    }
    const schema = await res.json();
    if (!getGraphSubsetFromSchema(schema).ready) {
      throw new Error('Schema projection metadata is unavailable');
    }
    return {
      ...schema,
      contextIdentity,
      requestedContext: { kbSlug: context.kbSlug, teamId: context.teamId || null },
    };
  } catch (err) {
    console.error('Failed to fetch schema:', err);
    throw err;
  }
});

const requestedSchemaLoadableAtom = loadable(schemaAtom);

function retainUnchangedDefinitions(previous, next) {
  if (Object.is(previous, next)) return previous;
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object'
    || Array.isArray(previous) !== Array.isArray(next)) return next;

  const keys = Object.keys(next);
  let unchanged = keys.length === Object.keys(previous).length;
  let retained = next;
  for (const key of keys) {
    const value = retainUnchangedDefinitions(previous[key], next[key]);
    if (!Object.hasOwn(previous, key) || !Object.is(value, previous[key])) unchanged = false;
    if (!Object.is(value, next[key])) {
      if (retained === next) retained = Array.isArray(next) ? next.slice() : { ...next };
      retained[key] = value;
    }
  }
  return unchanged ? previous : retained;
}

// selectAtom's previous slice belongs to the Jotai store. Retain only definitions,
// never a previous team's subset or a schema-name-based response cache.
const schemaDefinitionsAtom = selectAtom(requestedSchemaLoadableAtom, (result, previous) => {
  if (result.state !== 'hasData' || !result.data) return previous ?? null;
  return retainUnchangedDefinitions(previous, {
    requestedContext: result.data.requestedContext,
    concept_types: result.data.concept_types,
    arrow_types: result.data.arrow_types,
    base_attributes: result.data.base_attributes,
  });
});

// Team-specific attribute options can change while node presentation stays equal.
const retainedSchemaPresentationAtom = selectAtom(schemaDefinitionsAtom, (definitions, previous) => {
  if (!definitions) return null;
  return retainUnchangedDefinitions(previous, {
    concept_types: (definitions.concept_types || []).map(({ type_name, display, subtitle_attributes }) => ({
      type_name,
      display,
      subtitle_attributes,
    })),
  });
});

export const schemaPresentationAtom = atom((get) => {
  const context = get(activeKnowledgebaseContextAtom);
  const definitions = get(schemaDefinitionsAtom);
  if (!context?.kbSlug || definitions?.requestedContext.kbSlug !== context.kbSlug) return null;
  return get(retainedSchemaPresentationAtom);
});

export const schemaLoadableAtom = atom((get) => {
  const result = get(requestedSchemaLoadableAtom);
  const definitions = get(schemaDefinitionsAtom);
  if (result.state !== 'hasData' || !result.data) return result;
  if (result.data.contextIdentity !== getSchemaContextIdentity(get(activeKnowledgebaseContextAtom))) {
    return { state: 'loading' };
  }
  return { state: 'hasData', data: { ...result.data, ...definitions } };
});

export const schemaReadinessAtom = atom((get) => {
  const result = get(schemaLoadableAtom);
  const contextIdentity = getSchemaContextIdentity(get(activeKnowledgebaseContextAtom));
  const ready = Boolean(contextIdentity && result.state === 'hasData'
    && result.data?.contextIdentity === contextIdentity
    && getGraphSubsetFromSchema(result.data).ready);
  return { ready, contextIdentity: ready ? contextIdentity : null };
});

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
export function getDefaultArrowTypeFromSchema(schema) {
  const arrowTypes = schema?.arrow_types;
  if (!Array.isArray(arrowTypes) || arrowTypes.length !== 1 || !arrowTypes[0]?.type_name) {
    throw new Error('Creating a relation requires exactly one registered arrow type in the active schema');
  }
  return arrowTypes[0].type_name;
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
  const context = schema?.graph_subset;
  const fieldName = schema?.graph_subset_field;
  const ready = Boolean(schema && Object.hasOwn(schema, 'graph_subset_field')
    && (fieldName === null || (typeof fieldName === 'string' && fieldName.length > 0))
    && context?.field_name === fieldName
    && Array.isArray(context?.values) && Array.isArray(context?.assigned_values));
  return {
    ready,
    fieldName: ready ? fieldName : null,
    values: ready ? context.values : [],
    assignedValues: ready ? context.assigned_values : [],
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
  return text.replace(/\u200B|\u200C|\u200D|\uFEFF/g, '').replace(/\s+/g, ' ').trim();
}

export function getBaseAttributesFromSchema(schema) {
  if (!schema) {
    return [];
  }

  return schema.base_attributes || [];
}
