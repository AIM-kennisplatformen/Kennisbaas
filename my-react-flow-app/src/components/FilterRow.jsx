import { X } from 'lucide-react';
import { useAtom } from 'jotai';
import { formatQuery } from '../search/queryLanguage';
import { duplicateTitleAtom } from '../store/duplicateTitleAtoms';
import { problemText, termLabel } from '../utils/searchDraft';
import { Hint } from './Hint';
import { Button } from './ui/button';

/**
 * The row under the search box while a filter is applied (design section 5): one chip per term, how many concepts
 * are shown, how many are held although they do not match, and the two actions that apply at once.
 *
 * @param {object} props
 * @param {ReturnType<import('../hooks/useMapFilter').useMapFilter>} props.filter
 * @param {ReturnType<import('../hooks/useMapSearch').useMapSearch>} props.search
 */
export function FilterRow({ filter, search }) {
  const { terms, problems, subsetIds, shownIds, heldIds, waiting, active, catalogue } = filter;
  const [duplicate, setDuplicate] = useAtom(duplicateTitleAtom);
  if (terms.length === 0) return null;
  // The message goes when the concept is no longer hidden, however it came to be shown.
  const hiddenDuplicate = duplicate && !shownIds.has(duplicate.id) ? duplicate : null;
  const held = heldIds.size;
  const remove = (index) => filter.setFilter(formatQuery(terms.filter((_, at) => at !== index)));
  return (
    <div
      data-testid="filter-row"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-300 bg-white/95 px-2 py-1.5 text-xs text-slate-700 shadow-lg backdrop-blur-sm"
    >
      <ul aria-label="Filter" className="contents">
        {terms.map((term, index) => {
          const label = termLabel(term, catalogue);
          const problem = problems.find((candidate) => candidate.index === index);
          return (
            <li
              key={`${index}-${label}`}
              data-testid="filter-chip"
              data-problem={problem ? problem.reason : undefined}
              className={`flex items-center rounded-full border text-xs ${problem
                ? 'border-dashed border-amber-600 bg-amber-50 text-amber-900'
                : 'border-slate-300 bg-slate-100 text-slate-800'}`}
            >
              <button
                type="button"
                className="rounded-l-full py-0.5 pl-2.5 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                onClick={() => search.editFilterTerm(index)}
              >
                {label}
                {problem && <span className="ml-1 font-medium">({problemText(problem.reason)})</span>}
              </button>
              <Hint label={`Remove filter ${label}`}>
                <button
                  type="button"
                  aria-label={`Remove filter ${label}`}
                  className="rounded-r-full py-0.5 pl-0.5 pr-1.5 outline-none hover:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-500"
                  onClick={() => remove(index)}
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </Hint>
            </li>
          );
        })}
      </ul>
      <span role="status" aria-live="polite" data-testid="filter-count" className="font-medium">
        {waiting && !active
          ? 'Filter applies when the layout is done'
          : `${shownIds.size} of ${subsetIds.size} shown`}
        {held > 0 && <span data-testid="filter-held">{` · ${held} outside filter`}</span>}
      </span>
      {held > 0 && (
        <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={filter.refresh}>
          Refresh
        </Button>
      )}
      <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={filter.clear}>
        Clear
      </Button>
      {hiddenDuplicate && (
        <div role="status" data-testid="filter-duplicate" className="flex basis-full items-center gap-2">
          <span>{`“${hiddenDuplicate.title}” already exists but is hidden by the filter`}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => { search.showConcept(hiddenDuplicate.id); setDuplicate(null); }}
          >
            Show it
          </Button>
          <Hint label="Dismiss">
            <button
              type="button"
              aria-label="Dismiss"
              className="rounded-full p-0.5 outline-none hover:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-500"
              onClick={() => setDuplicate(null)}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </Hint>
        </div>
      )}
    </div>
  );
}

/** The message in the middle of the map when the filter leaves nothing to draw. */
export function FilterEmptyNotice({ filter }) {
  if (!filter.active || filter.shownIds.size > 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
      <div
        role="status"
        data-testid="filter-empty"
        className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-300 bg-white/95 px-4 py-3 text-sm text-slate-800 shadow-lg backdrop-blur-sm"
      >
        <span>No concept matches this filter</span>
        <Button type="button" variant="outline" size="sm" onClick={filter.clear}>Clear filter</Button>
      </div>
    </div>
  );
}
