export const ENTITY_COLORS = {
  musician: '#4CAF50',
  band: '#FF5722',
  song: '#2196F3',
  genre: '#9C27B0',
  instrument: '#FF9800',
  nugget: '#607D8B'
};

export const PASTEL_COLORS = {
  musician: '#E8F5E9',
  band: '#FFEBE9',
  song: '#E3F2FD',
  genre: '#F3E5F5',
  instrument: '#FFF3E0',
  nugget: '#ECEFF1'
};

export function getEntityColor(type) {
  return ENTITY_COLORS[type] || ENTITY_COLORS.nugget;
}

export function getPastelColor(type) {
  return PASTEL_COLORS[type] || PASTEL_COLORS.nugget;
}