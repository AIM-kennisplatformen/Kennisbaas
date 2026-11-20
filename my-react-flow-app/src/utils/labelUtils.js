/**
 * Format a type_name for display: replace underscores and capitalize the first letter.
 * @param {string} typeName - The raw type_name (e.g. "unidentified_flying_concept")
 * @returns {string} Formatted name (e.g. "Unidentified flying concept")
 */
export function formatTypeName(typeName) {
  if (!typeName) return '';
  return typeName[0].toUpperCase() + typeName.slice(1).replace(/_/g, ' ');
}

/**
 * Given a desired label and the current set of entities, return a unique label.
 * If the label already exists (case-insensitive), append a sequence number: "Name (2)", "Name (3)", etc.
 *
 * @param {string} desiredLabel - The label the user wants
 * @param {Array} entities - Array of all current entity objects (each has a .label property)
 * @param {string|null} excludeEntityId - Entity ID to exclude from the check (for edits — don't conflict with self)
 * @returns {string} A unique label
 */
export function ensureUniqueLabel(desiredLabel, entities, excludeEntityId = null) {
  if (!desiredLabel || !entities || entities.length === 0) {
    return desiredLabel;
  }

  const normalizedDesired = desiredLabel.trim().toLowerCase();

  // Build set of existing labels (excluding the entity being edited)
  const existingLabels = new Set(
    entities
      .filter(e => e && (!excludeEntityId || String(e.concept_uuid) !== String(excludeEntityId)))
      .map(e => (e.label || '').trim().toLowerCase())
      .filter(l => l.length > 0)
  );

  if (!existingLabels.has(normalizedDesired)) {
    return desiredLabel.trim();
  }

  // Strip any existing sequence number suffix like " (2)" to get the base name
  const baseMatch = desiredLabel.trim().match(/^(.+?)\s*\(\d+\)$/);
  const baseName = baseMatch ? baseMatch[1].trim() : desiredLabel.trim();
  const normalizedBase = baseName.toLowerCase();

  // Find the next available sequence number
  let seq = 2;
  while (existingLabels.has(`${normalizedBase} (${seq})`)) {
    seq++;
  }

  return `${baseName} (${seq})`;
}
