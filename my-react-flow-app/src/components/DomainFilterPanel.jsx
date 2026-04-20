import { memo, useCallback } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  enabledDomainsAtom,
  enabledLinkKindsAtom,
  focusDomainAtom,
  isDefaultDemandFilterAtom,
  LINK_KIND_OPTIONS,
  resetDemandFilterAtom,
} from '../store/demandFilterAtoms';
import {
  DEMAND_DOMAINS,
  DEMAND_DOMAIN_COLORS,
} from '../utils/domainColors';
import { Checkbox } from './ui/checkbox';
import { Button } from './ui/button';

const LINK_KIND_LABELS = {
  'p-s': 'Problem → Solution',
  's-p': 'Solution → Problem',
  'p-p': 'Problem ↔ Problem',
  's-s': 'Solution ↔ Solution',
};

function toggleInSet(set, value) {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}

export const DomainFilterPanel = memo(function DomainFilterPanel() {
  const [enabledDomains, setEnabledDomains] = useAtom(enabledDomainsAtom);
  const [enabledLinkKinds, setEnabledLinkKinds] = useAtom(enabledLinkKindsAtom);
  const [focusDomain, setFocusDomain] = useAtom(focusDomainAtom);
  const isDefault = useAtomValue(isDefaultDemandFilterAtom);
  const reset = useSetAtom(resetDemandFilterAtom);

  const handleToggleDomain = useCallback((domain) => {
    setEnabledDomains((current) => toggleInSet(current, domain));
  }, [setEnabledDomains]);

  const handleToggleLinkKind = useCallback((kind) => {
    setEnabledLinkKinds((current) => toggleInSet(current, kind));
  }, [setEnabledLinkKinds]);

  const handleFocus = useCallback((domain) => {
    setFocusDomain((current) => (current === domain ? null : domain));
  }, [setFocusDomain]);

  return (
    <aside
      className="pointer-events-auto fixed top-20 right-4 z-20 w-64 rounded-lg border border-stone-200 bg-white/95 p-3 text-sm shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95"
      aria-label="DEMAND graph filters"
    >
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-600 dark:text-stone-300">
          Filter
        </h3>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[10px] uppercase tracking-wider"
          onClick={() => reset()}
          disabled={isDefault}
        >
          Reset
        </Button>
      </div>

      <section className="mb-3">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
          Domains
        </div>
        <ul className="space-y-1">
          {DEMAND_DOMAINS.map((domain) => {
            const color = DEMAND_DOMAIN_COLORS[domain];
            const checked = enabledDomains.has(domain);
            const isFocused = focusDomain === domain;
            return (
              <li key={domain} className="flex items-center gap-2">
                <Checkbox
                  id={`demand-filter-${domain}`}
                  checked={checked}
                  onCheckedChange={() => handleToggleDomain(domain)}
                />
                <span
                  className="h-2.5 w-2.5 flex-none rounded-full"
                  style={{ backgroundColor: color }}
                  aria-hidden
                />
                <label
                  htmlFor={`demand-filter-${domain}`}
                  className="flex-1 cursor-pointer text-[12px] text-stone-700 dark:text-stone-200"
                >
                  {domain}
                </label>
                <button
                  type="button"
                  onClick={() => handleFocus(domain)}
                  aria-pressed={isFocused}
                  title={isFocused ? 'Clear focus' : `Focus on ${domain}`}
                  className={`rounded px-1 text-[10px] font-semibold uppercase tracking-wider transition ${
                    isFocused
                      ? 'bg-stone-800 text-white dark:bg-stone-100 dark:text-stone-900'
                      : 'text-stone-500 hover:bg-stone-100 dark:text-stone-400 dark:hover:bg-stone-800'
                  }`}
                >
                  focus
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
          Link types
        </div>
        <ul className="space-y-1">
          {LINK_KIND_OPTIONS.map((kind) => {
            const checked = enabledLinkKinds.has(kind);
            return (
              <li key={kind} className="flex items-center gap-2">
                <Checkbox
                  id={`demand-filter-link-${kind}`}
                  checked={checked}
                  onCheckedChange={() => handleToggleLinkKind(kind)}
                />
                <label
                  htmlFor={`demand-filter-link-${kind}`}
                  className="flex-1 cursor-pointer text-[12px] text-stone-700 dark:text-stone-200"
                >
                  {LINK_KIND_LABELS[kind]}
                </label>
              </li>
            );
          })}
        </ul>
      </section>
    </aside>
  );
});
