import { DEFAULT_SCHEMA_STYLE, getStyleFromSchema } from '../store/schemaAtom';

function expandHexColor(color) {
  if (typeof color !== 'string') {
    return DEFAULT_SCHEMA_STYLE.color;
  }

  const normalized = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(normalized)) {
    return normalized;
  }

  if (/^#[0-9a-f]{3}$/i.test(normalized)) {
    return `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`;
  }

  return DEFAULT_SCHEMA_STYLE.color;
}

function mixHexColors(baseColor, mixColor, ratio = 0.35) {
  const safeBase = expandHexColor(baseColor).slice(1);
  const safeMix = expandHexColor(mixColor).slice(1);

  const mixedChannels = [0, 2, 4].map((offset) => {
    const baseChannel = Number.parseInt(safeBase.slice(offset, offset + 2), 16);
    const mixChannel = Number.parseInt(safeMix.slice(offset, offset + 2), 16);
    return Math.round(baseChannel + (mixChannel - baseChannel) * ratio);
  });

  return `#${mixedChannels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

export function getEntityColor(typeName, schema = null) {
  return getStyleFromSchema(schema, typeName).color || DEFAULT_SCHEMA_STYLE.color;
}

export function getPastelColor(typeName, schema = null) {
  return getStyleFromSchema(schema, typeName).bg_color || DEFAULT_SCHEMA_STYLE.bg_color;
}

export function getLightEntityColor(typeName, schema = null) {
  return mixHexColors(getEntityColor(typeName, schema), '#ffffff', 0.35);
}
