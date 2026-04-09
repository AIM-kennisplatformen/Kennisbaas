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

export function pickDistinctColor(usedColors = []) {
  const normalizedUsedColors = new Set(
    usedColors
      .filter((color) => typeof color === 'string' && color.length > 0)
      .map((color) => color.toLowerCase()),
  );

  const availableColors = COLLABORATOR_COLORS.filter(
    (color) => !normalizedUsedColors.has(color.toLowerCase()),
  );

  const palette = availableColors.length > 0 ? availableColors : COLLABORATOR_COLORS;
  return palette[Math.floor(Math.random() * palette.length)];
}
