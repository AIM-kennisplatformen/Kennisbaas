export function normalizeEntityRecord(key, entityData) {
  if (!entityData || typeof entityData !== 'object') return null;
  return {
    ...entityData,
    concept_uuid: String(entityData.concept_uuid ?? key),
    label: entityData.label ?? '',
    type_name: entityData.type_name ?? 'unidentified_flying_concept',
    position_x: Number(entityData.position_x ?? 0),
    position_y: Number(entityData.position_y ?? 0),
    has_wiki: entityData.has_wiki ?? false,
    is_unplaced: entityData.is_unplaced ?? false,
  };
}

export function normalizeEdgeRecord(key, edgeData) {
  if (!edgeData || typeof edgeData !== 'object') return null;
  return {
    ...edgeData,
    arrow_uuid: String(edgeData.arrow_uuid ?? key),
    source_concept_uuid: String(edgeData.source_concept_uuid ?? ''),
    target_concept_uuid: String(edgeData.target_concept_uuid ?? ''),
    label_forward: edgeData.label_forward ?? '',
    label_backward: edgeData.label_backward ?? '',
    flipped_direction: edgeData.flipped_direction ?? false,
  };
}
