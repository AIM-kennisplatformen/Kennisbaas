import {
  getAttributesFromSchema,
  getNeededAttributesFromSchema,
} from '../store/schemaAtom';

const DEFAULT_UNIDENTIFIED_TYPE = 'unidentified_flying_concept';

function isEmptyFieldValue(value) {
  return value === null
    || value === undefined
    || value === ''
    || (Array.isArray(value) && value.length === 0);
}

/**
 * Validates a node/entity and returns an array of validation issues.
 *
 * Structural checks (always applied):
 * - type_name must be set and not the generic unidentified placeholder.
 * - label must be non-empty and free of placeholder markers.
 *
 * Schema-driven checks:
 * - If the schema declares `needed_attributes` for this entity's type,
 *   each listed field must have a non-empty value.
 * - If `needed_attributes` is not declared, falls back to checking
 *   schema-required fields (backwards-compatible).
 *
 * @param {Object} entity - The entity to validate
 * @param {Object | null} schema - Optional discovered backend schema
 * @returns {Array} Array of issue objects with field, label, message, and severity
 */
export function validateNode(entity, schema = null) {
  if (!entity) {
    return [];
  }

  const issues = [];
  const entitySchema = getAttributesFromSchema(schema, entity.type_name);

  // ── Structural checks (domain-independent) ────────────────────

  // Check type - missing or generic unidentified type is considered incomplete.
  if (!entity.type_name || entity.type_name === DEFAULT_UNIDENTIFIED_TYPE) {
    issues.push({
      field: 'type_name',
      label: 'Type',
      message: 'Needs a concept type',
      severity: 'warning'
    });
  }

  // Check label - missing or contains placeholder markers.
  if (!entity.label || entity.label.includes('????')) {
    issues.push({
      field: 'label',
      label: 'Title',
      message: entity.label ? 'Label contains placeholder' : 'Title is missing',
      severity: 'error'
    });
  }

  // Check wiki presence — entity.has_wiki is a server-maintained boolean projection
  if (!entity.has_wiki) {
    issues.push({
      field: 'has_wiki',
      label: 'Wiki',
      message: 'Does not have a wiki article yet',
      severity: 'warning',
    });
  }

  // ── Schema-driven "needed" checks ─────────────────────────────

  const neededNames = getNeededAttributesFromSchema(schema, entity.type_name);

  if (neededNames && Array.isArray(neededNames)) {
    // Build a lookup for attribute metadata (labels, etc.)
    const attrByName = new Map(entitySchema.map((a) => [a.name, a]));

    for (const fieldName of neededNames) {
      const value = entity[fieldName];
      if (isEmptyFieldValue(value)) {
        const meta = attrByName.get(fieldName);
        const fieldLabel = meta?.label ?? fieldName.replace(/_/g, ' ');
        issues.push({
          field: fieldName,
          label: fieldLabel,
          message: `${fieldLabel} is needed`,
          severity: 'warning',
        });
      }
    }
  } else {
    // Fallback: check schema-required fields when needed_attributes
    // is not declared for this type.
    const requiredFields = entitySchema.filter((field) => field.required);
    requiredFields.forEach((field) => {
      const value = entity[field.name];
      if (isEmptyFieldValue(value)) {
        issues.push({
          field: field.name,
          label: field.label,
          message: `${field.label} is required`,
          severity: 'error',
        });
      }
    });
  }

  return issues;
}

/**
 * Gets all unfinished nodes from an array of entities.
 * @param {Array} entities - Array of entity objects
 * @param {Object | null} schema - Optional discovered backend schema
 * @returns {Array} Array of objects containing entity and its validation issues
 */
export function getUnfinishedNodes(entities, schema = null) {
  if (!entities || !Array.isArray(entities)) {
    return [];
  }
  
  return entities
    .map(entity => {
      const issues = validateNode(entity, schema);
      return issues.length > 0 ? { entity, issues } : null;
    })
    .filter(Boolean)
    .sort((a, b) => {
      // Sort by number of errors (descending), then by entity label.
      const aErrors = a.issues.filter(i => i.severity === 'error').length;
      const bErrors = b.issues.filter(i => i.severity === 'error').length;
      if (bErrors !== aErrors) return bErrors - aErrors;
      return (a.entity.label || '').localeCompare(b.entity.label || '');
    });
}

/**
 * Gets the count of unfinished nodes.
 * @param {Array} entities - Array of entity objects
 * @param {Object | null} schema - Optional discovered backend schema
 * @returns {number} Count of unfinished nodes
 */
export function getUnfinishedCount(entities, schema = null) {
  return getUnfinishedNodes(entities, schema).length;
}

/**
 * Checks if a single entity is unfinished (has any validation issues).
 * @param {Object} entity - The entity to check
 * @returns {boolean} True if the entity is unfinished, false otherwise
 */
export function isNodeUnfinished(entity, schema = null) {
  if (!entity) return false;
  const issues = validateNode(entity, schema);
  return issues.length > 0;
}
