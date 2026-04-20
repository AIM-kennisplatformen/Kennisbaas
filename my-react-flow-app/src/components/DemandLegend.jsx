import { memo } from 'react';
import {
  DEMAND_DOMAINS,
  DEMAND_DOMAIN_COLORS,
} from '../utils/domainColors';

const LINK_LEGEND = [
  { kind: 'p-s', symbol: '↓', description: 'Problem → Solution' },
  { kind: 's-p', symbol: '↑', description: 'Solution → Problem' },
  { kind: 'p-p', symbol: '↔', description: 'Problem ↔ Problem' },
  { kind: 's-s', symbol: '↔', description: 'Solution ↔ Solution' },
];

export const DemandLegend = memo(function DemandLegend() {
  return (
    <aside
      className="pointer-events-auto fixed bottom-4 left-4 z-20 w-56 rounded-lg border border-stone-200 bg-white/95 p-3 text-[11px] shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95"
      aria-label="DEMAND graph legend"
    >
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
        Domains
      </div>
      <ul className="mb-2 grid grid-cols-2 gap-x-2 gap-y-1">
        {DEMAND_DOMAINS.map((domain) => (
          <li key={domain} className="flex items-center gap-1.5 truncate">
            <span
              className="h-2 w-2 flex-none rounded-full"
              style={{ backgroundColor: DEMAND_DOMAIN_COLORS[domain] }}
              aria-hidden
            />
            <span className="truncate text-stone-700 dark:text-stone-200" title={domain}>
              {domain}
            </span>
          </li>
        ))}
      </ul>

      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
        Link types
      </div>
      <ul className="space-y-0.5">
        {LINK_LEGEND.map(({ kind, symbol, description }) => (
          <li key={kind} className="flex items-center gap-2">
            <span
              className="inline-flex h-4 w-6 flex-none items-center justify-center rounded bg-stone-100 font-mono text-[11px] text-stone-700 dark:bg-stone-800 dark:text-stone-200"
              aria-hidden
            >
              {symbol}
            </span>
            <span className="text-stone-700 dark:text-stone-200">{description}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] leading-tight text-stone-500 dark:text-stone-400">
        Stacked outlines indicate additional domains on a node.
      </p>
    </aside>
  );
});
