const FALLBACK_PALETTE = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#65a30d'];

function hash(text) {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

const HEX = /^#[0-9a-f]{3,8}$/i;

/** Colour and label for a concept type, from the snapshot's manifest; neutral derivation when it has none. */
export function typeStyle(types, typeName) {
  const entry = types?.[typeName];
  const color = entry?.color && HEX.test(entry.color) ? entry.color : FALLBACK_PALETTE[hash(typeName ?? '') % FALLBACK_PALETTE.length];
  const background = entry?.bg_color && HEX.test(entry.bg_color) ? entry.bg_color : `color-mix(in srgb, ${color} 14%, white)`;
  return { label: entry?.label ?? typeName ?? '', color, background };
}
