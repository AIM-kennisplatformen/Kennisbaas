import { useEffect, useRef, useState } from 'react';

import { ConceptLink } from './ConceptLink';
import { typeStyle } from './typeStyle';

const DEBOUNCE_MS = 250;

export function SearchBox({ search, types, onSearch, onClear, onOpen }) {
  const [value, setValue] = useState('');
  const lastSent = useRef('');

  useEffect(() => {
    const trimmed = value.trim();
    if (trimmed === lastSent.current) return undefined;
    const timer = setTimeout(() => {
      lastSent.current = trimmed;
      if (trimmed) onSearch(trimmed);
      else onClear();
    }, trimmed ? DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
  }, [value, onSearch, onClear]);

  function reset() {
    setValue('');
    lastSent.current = '';
    onClear();
  }

  const active = value.trim() !== '' && search.query !== '';

  return (
    <div className="relative w-full" role="search">
      <label htmlFor="published-search" className="sr-only">
        Search this site
      </label>
      <input
        id="published-search"
        type="search"
        value={value}
        placeholder="Search titles, details and articles"
        autoComplete="off"
        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:outline-2 focus:outline-blue-600"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') reset();
        }}
      />
      {active && (
        <div
          data-testid="search-results"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-auto rounded-md border border-slate-200 bg-white shadow-lg"
        >
          {search.status === 'loading' && (
            <p role="status" className="px-3 py-2 text-sm text-slate-500">
              Searching…
            </p>
          )}
          {search.status === 'error' && (
            <p role="alert" className="px-3 py-2 text-sm text-red-700">
              Search is temporarily unavailable.{' '}
              <button type="button" className="underline" onClick={() => onSearch(value.trim())}>
                Try again
              </button>
            </p>
          )}
          {search.status === 'ready' && search.results.length === 0 && (
            <p role="status" className="px-3 py-2 text-sm text-slate-500">
              No concepts match “{search.query}”.
            </p>
          )}
          {search.status === 'ready' && search.results.length > 0 && (
            <ul>
              {search.results.map(({ concept, snippet }) => {
                const style = typeStyle(types, concept.type_name);
                return (
                  <li key={concept.uuid} className="border-b border-slate-100 last:border-0">
                    <ConceptLink
                      uuid={concept.uuid}
                      data-testid={`search-result-${concept.uuid}`}
                      className="block px-3 py-2 hover:bg-slate-50 focus-visible:bg-slate-100"
                      onOpen={(uuid) => {
                        reset();
                        onOpen(uuid);
                      }}
                    >
                      <span className="flex items-center gap-2 text-sm font-medium text-slate-900">
                        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: style.color }} />
                        {concept.label}
                        <span className="text-xs font-normal text-slate-500">{style.label}</span>
                      </span>
                      {snippet && <span className="mt-0.5 block text-xs text-slate-600">{snippet}</span>}
                    </ConceptLink>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
