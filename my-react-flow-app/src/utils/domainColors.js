/**
 * Palette for the 7 DEMAND domains.  Primary (first) domain on a concept
 * determines the node accent colour; additional domains contribute a
 * secondary outline on the node.
 *
 * Keeping the mapping data-driven and centralised here so both the node
 * renderer and the legend/filter components read from a single source.
 */
export const DEMAND_DOMAINS = [
  'Responsible Data',
  'Data Governance',
  'Data Semantics Description',
  'Data Spaces',
  'DataOps',
  'AI Engineering',
  'Cross-cutting',
];

export const DEMAND_DOMAIN_COLORS = {
  'Responsible Data': '#D32F2F',
  'Data Governance': '#1976D2',
  'Data Semantics Description': '#7B1FA2',
  'Data Spaces': '#0097A7',
  'DataOps': '#388E3C',
  'AI Engineering': '#F57C00',
  'Cross-cutting': '#455A64',
};

export const DEMAND_DOMAIN_FALLBACK_COLOR = '#607D8B';

/**
 * Parse a stored `domains` attribute (comma-separated string) into an array
 * of unique, trimmed domain names, preserving source order.
 */
export function parseDomains(rawDomains) {
  if (!rawDomains || typeof rawDomains !== 'string') return [];
  const seen = new Set();
  const domains = [];
  for (const raw of rawDomains.split(',')) {
    const name = raw.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    domains.push(name);
  }
  return domains;
}

export function getDomainColor(domain) {
  if (!domain) return DEMAND_DOMAIN_FALLBACK_COLOR;
  return DEMAND_DOMAIN_COLORS[domain] || DEMAND_DOMAIN_FALLBACK_COLOR;
}

/**
 * Return the primary (first) domain colour or null if the entity has no
 * domains attribute.  Callers can fall back to the schema-driven type colour.
 */
export function getPrimaryDomainColor(rawDomains) {
  const [primary] = parseDomains(rawDomains);
  return primary ? getDomainColor(primary) : null;
}
