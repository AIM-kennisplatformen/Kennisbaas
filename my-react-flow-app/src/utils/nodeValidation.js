import { getAttributesFromSchema } from '../store/schemaAtom';

const DEFAULT_UNIDENTIFIED_TYPE = 'unidentified_flying_concept';

/**
 * Validates a node/entity and returns an array of validation issues.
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
  
  // Check type - missing or generic unidentified type is considered incomplete.
  if (!entity.type_name || entity.type_name === DEFAULT_UNIDENTIFIED_TYPE) {
    issues.push({
      field: 'type_name',
      label: 'Type',
      message: 'Type is missing or still unidentified',
      severity: 'warning'
    });
  }
  
  // Check label - missing or contains placeholder markers.
  if (!entity.label || entity.label.includes('????')) {
    issues.push({
      field: 'label',
      label: 'Label',
      message: entity.label ? 'Label contains placeholder' : 'Label is missing',
      severity: 'error'
    });
  }
  
  // Check required attributes based on discovered schema.
  const requiredFields = entitySchema.filter((field) => field.required);
  requiredFields.forEach(field => {
    const value = entity[field.name];
    if (value === null || value === undefined || value === '') {
      issues.push({
        field: field.name,
        label: field.label,
        message: `${field.label} is required`,
        severity: 'error'
      });
    }
  });
  
  // Check description - empty or undefined
  if (!entity.description || entity.description.trim() === '') {
    issues.push({
      field: 'description',
      label: 'Description',
      message: 'Description is empty',
      severity: 'warning'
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
