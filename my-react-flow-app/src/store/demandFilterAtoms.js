import { atom } from 'jotai';
import { DEMAND_DOMAINS } from '../utils/domainColors';

/**
 * DEMAND-schema filter state.  Other schemas simply never read from these
 * atoms; flipping the filters off again restores the default (all on).
 *
 * Kept as plain Sets / strings rather than an object-of-booleans so that
 * React Flow effects can ask quick "is this domain / link-type currently
 * visible?" questions without repeated object spreads.
 */

const ALL_DOMAINS_SET = new Set(DEMAND_DOMAINS);

/** Set<string> of domain names that are currently visible. */
export const enabledDomainsAtom = atom(new Set(DEMAND_DOMAINS));

export const LINK_KIND_OPTIONS = ['p-s', 's-p', 'p-p', 's-s'];

/** Set<string> of link-kinds (p-s, s-p, p-p, s-s) that are currently visible. */
export const enabledLinkKindsAtom = atom(new Set(LINK_KIND_OPTIONS));

/**
 * Optional "focus" domain: when set, only nodes of that domain plus their
 * direct neighbours are visible regardless of the enabledDomainsAtom toggles.
 * `null` disables focus mode.
 */
export const focusDomainAtom = atom(null);

export const isDefaultDemandFilterAtom = atom((get) => {
  const domains = get(enabledDomainsAtom);
  const kinds = get(enabledLinkKindsAtom);
  const focus = get(focusDomainAtom);
  if (focus) return false;
  if (domains.size !== ALL_DOMAINS_SET.size) return false;
  if (kinds.size !== LINK_KIND_OPTIONS.length) return false;
  for (const d of ALL_DOMAINS_SET) {
    if (!domains.has(d)) return false;
  }
  return true;
});

export const resetDemandFilterAtom = atom(null, (_get, set) => {
  set(enabledDomainsAtom, new Set(DEMAND_DOMAINS));
  set(enabledLinkKindsAtom, new Set(LINK_KIND_OPTIONS));
  set(focusDomainAtom, null);
});

/**
 * Derive the link-kind (p-s / s-p / p-p / s-s) from an edge payload plus the
 * types of the connected concepts.
 *
 *   type_name = 'problem_solution_arrow' + problem_is_source:
 *     true  -> 'p-s'   false -> 's-p'
 *   type_name = 'peer_arrow':
 *     look at source/target concept type to decide p-p vs s-s
 *   anything else -> null (not filterable)
 */
export function deriveLinkKind(edge, sourceType, targetType) {
  const typeName = edge?.type_name || edge?.data?.type_name;
  if (typeName === 'problem_solution_arrow') {
    if (edge.problem_is_source === true) return 'p-s';
    if (edge.problem_is_source === false) return 's-p';
    // Fall back to inferring from the concept types if the flag is missing
    if (sourceType === 'problem' && targetType === 'solution') return 'p-s';
    if (sourceType === 'solution' && targetType === 'problem') return 's-p';
    return null;
  }
  if (typeName === 'peer_arrow') {
    if (sourceType === 'problem' && targetType === 'problem') return 'p-p';
    if (sourceType === 'solution' && targetType === 'solution') return 's-s';
    return null;
  }
  return null;
}
