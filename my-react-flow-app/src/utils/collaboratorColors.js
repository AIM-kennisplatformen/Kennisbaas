export const COLLABORATOR_COLORS = [
  '#14B8A6',
  '#FF6B6B',
  '#8B5CF6',
  '#F59E0B',
  '#6366F1',
  '#10B981',
  '#F43F5E',
  '#0EA5E9',
  '#F97316',
  '#D946EF',
  '#84CC16',
  '#06B6D4',
  '#EF4444',
  '#A855F7',
  '#22C55E',
  '#3B82F6',
];

// Account identity, not room membership or a random session, owns the color.
export function getCollaboratorColor(userId) {
  let hash = 2166136261;
  for (const character of userId) {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  }
  return COLLABORATOR_COLORS[(hash >>> 0) % COLLABORATOR_COLORS.length];
}
