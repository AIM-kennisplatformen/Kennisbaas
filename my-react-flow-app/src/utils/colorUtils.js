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

export const ENTITY_EMOJI = {
  musician: '\u{1F464}',
  band: '\u{1F3B8}',
  song: '\u{1F3B5}',
  genre: '\u{1F3BC}',
  instrument: '\u{1F3B9}',
  nugget: '\u{2B50}',
};

export function getEntityColor(type) {
  return ENTITY_COLORS[type] || ENTITY_COLORS.nugget;
}

export function getPastelColor(type) {
  return PASTEL_COLORS[type] || PASTEL_COLORS.nugget;
}

export function getEntityEmoji(type) {
  return ENTITY_EMOJI[type] || ENTITY_EMOJI.nugget;
}

export const ENTITY_TYPES = Object.keys(ENTITY_COLORS);
