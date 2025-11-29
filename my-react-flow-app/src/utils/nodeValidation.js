import { entitySchemas } from './entitySchema';

/**
 * Validates a node/entity and returns an array of validation issues.
 * @param {Object} entity - The entity to validate
 * @returns {Array} Array of issue objects with field, label, message, and severity
 */
export function validateNode(entity) {
  const issues = [];
  const schema = entitySchemas[entity.type] || [];
  
  // Check type - missing or 'nugget' is considered incomplete
  if (!entity.type || entity.type === 'nugget') {
    issues.push({
      field: 'type',
      label: 'Type',
      message: 'Type is missing or set to nugget',
      severity: 'warning'
    });
  }
  
  // Check title - missing or contains "????" placeholder
  if (!entity.title || entity.title.includes('????')) {
    issues.push({
      field: 'title',
      label: 'Title',
      message: entity.title ? 'Title contains placeholder' : 'Title is missing',
      severity: 'error'
    });
  }
  
  // Check required attributes based on entity schema
  const requiredFields = schema.filter(f => f.needed);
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
 * @returns {Array} Array of objects containing entity and its validation issues
 */
export function getUnfinishedNodes(entities) {
  if (!entities || !Array.isArray(entities)) {
    return [];
  }
  
  return entities
    .map(entity => {
      const issues = validateNode(entity);
      return issues.length > 0 ? { entity, issues } : null;
    })
    .filter(Boolean)
    .sort((a, b) => {
      // Sort by number of errors (descending), then by entity title
      const aErrors = a.issues.filter(i => i.severity === 'error').length;
      const bErrors = b.issues.filter(i => i.severity === 'error').length;
      if (bErrors !== aErrors) return bErrors - aErrors;
      return (a.entity.title || '').localeCompare(b.entity.title || '');
    });
}

/**
 * Gets the count of unfinished nodes.
 * @param {Array} entities - Array of entity objects
 * @returns {number} Count of unfinished nodes
 */
export function getUnfinishedCount(entities) {
  return getUnfinishedNodes(entities).length;
}

/**
 * Checks if a single entity is unfinished (has any validation issues).
 * @param {Object} entity - The entity to check
 * @returns {boolean} True if the entity is unfinished, false otherwise
 */
export function isNodeUnfinished(entity) {
  if (!entity) return false;
  const issues = validateNode(entity);
  return issues.length > 0;
}