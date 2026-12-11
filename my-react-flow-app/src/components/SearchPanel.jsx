import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { parseQuery } from '../search/queryLanguage';
import { getLightEntityColor } from '../utils/colorUtils';
import { problemText, termLabel, withTokenKey, withTokenValue, writeValue } from '../utils/searchDraft';
import { FilterRow } from './FilterRow';
import { Hint } from './Hint';
import { Button } from './ui/button';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const SEARCH_ACTION_CLASS = 'min-h-7 min-w-14 border border-gray-500 px-2 text-xs text-gray-100 hover:bg-gray-700 hover:text-white';

function buildGroups({ token, getSuggestions, setText }) {
  const suggestions = getSuggestions();
  const groups = [];
  const complete = (text) => setText(`${text} `);
  if (suggestions.keys.length > 0) {
    groups.push({
      heading: 'Keys',
      rows: suggestions.keys.map((entry) => ({
        id: `key:${entry.key}`,
        kind: 'key',
        title: entry.kind === 'field' ? entry.label : entry.key,
        detail: entry.kind === 'reserved' ? entry.label : undefined,
        run: () => setText(withTokenKey(token, entry.key)),
      })),
    });
  }
  if (suggestions.values.length > 0) {
    groups.push({
      heading: 'Values',
      rows: suggestions.values.map((value) => ({
        id: `value:${value.text}`,
        kind: 'value',
        title: value.label,
        count: value.count,
        run: () => complete(withTokenValue(token, value.text)),
      })),
    });
  }
  if (suggestions.holding.length > 0) {
    groups.push({
      heading: 'Found as a value',
      showHeading: true,
      rows: suggestions.holding.map(({ field, count }) => ({
        id: `holding:${field.name}`,
        kind: 'holding',
        title: `${field.label}: ${token.word}`,
        count,
        run: () => complete(withTokenValue(token, writeValue(token.word), field.name)),
      })),
    });
  }
  return groups;
}

function DraftChip({ chip, index, problem, search, catalogue, focusInput, editButtonRef, onEditKeyDown }) {
  const term = useMemo(() => parseQuery(chip)[0], [chip]);
  const label = term ? termLabel(term, catalogue) : chip;
  return (
    <span
      data-testid="draft-chip"
      data-problem={problem ? problem.reason : undefined}
      className={`flex min-w-0 items-center rounded-full border text-xs ${problem
        ? 'border-dashed border-amber-600 bg-amber-50 text-amber-900'
        : 'border-sky-300 bg-sky-50 text-sky-950'}`}
    >
      <button
        ref={editButtonRef}
        type="button"
        aria-keyshortcuts="Delete"
        className="relative min-w-0 rounded-l-full py-0.5 pl-2 pr-1 text-left break-words outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:before:absolute focus-visible:before:inset-y-0 focus-visible:before:-left-1.5 focus-visible:before:w-px focus-visible:before:bg-sky-300"
        onKeyDown={(event) => onEditKeyDown(event, index)}
        onClick={() => { search.editChip(index); focusInput(); }}
      >
        {label}
        {problem && <span className="ml-1 font-medium">({problemText(problem.reason)})</span>}
      </button>
      <Hint label={`Remove ${label}`}>
        <button
          type="button"
          aria-label={`Remove ${label}`}
          className="shrink-0 rounded-r-full py-0.5 pl-0.5 pr-1.5 outline-none hover:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-500"
          onClick={() => { search.removeChip(index); focusInput(); }}
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      </Hint>
    </span>
  );
}

const SearchResults = memo(function SearchResults({ concepts, similar, schema, goTo, onOpenResult }) {
  const typeStyles = new Map();
  return (
    <>
      {similar && <h3 className="mt-2 mb-1 text-xs font-semibold text-gray-300">Similar titles</h3>}
      <ul aria-label={similar ? 'Similar titles' : 'Matches'} className="divide-y divide-gray-700">
        {concepts.map(({ entity, hidden }) => {
          const type = entity.type_name;
          if (!typeStyles.has(type)) typeStyles.set(type, { color: getLightEntityColor(type, schema) });
          return (
            <li key={entity.concept_uuid}>
              <button type="button"
                className="flex min-h-8 w-full items-center gap-x-2 rounded px-2 text-left text-sm hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-sky-300"
                onClick={() => { goTo(entity.concept_uuid); onOpenResult(); }}>
                <span className="min-w-0 flex-1 truncate font-medium" style={typeStyles.get(type)}>
                  {entity.label || 'Untitled'}
                </span>
                {hidden && <span className="shrink-0 text-xs text-gray-300">hidden by the filter</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
});

/** Query autocomplete, actions and matching concepts in the Search drawer. */
export function SearchPanel({ search, filter, onLeaveInput, onOpenResult }) {
  const { inputRef, chips, text, problems, token } = search;
  const [focused, setFocused] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const dropdownId = useId();
  const activeOption = useRef(null);
  const chipButtons = useRef([]);
  const pendingFocus = useRef(null);
  const openedKey = useRef(null);
  const groups = useMemo(() => focused ? buildGroups(search) : [], [focused, search]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const open = rows.length > 0;
  const activeIndex = activeId === null ? -1 : rows.findIndex((row) => row.id === activeId);
  const activeRow = rows[activeIndex];
  const optionId = (row) => `${dropdownId}-${encodeURIComponent(row.id)}`;
  const focusInput = () => inputRef.current?.focus();
  const count = search.matches.length;

  const focusBeforeChip = useCallback((index) => {
    const button = chipButtons.current[index];
    if (button) button.focus();
    else {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(0, 0);
    }
  }, [inputRef]);

  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if ('chipIndex' in target) focusBeforeChip(target.chipIndex);
    else inputRef.current?.setSelectionRange(target.textOffset, target.textOffset);
  }, [chips, text, focusBeforeChip, inputRef]);

  useLayoutEffect(() => {
    activeOption.current?.scrollIntoView({ block: 'nearest' });
  }, [activeRow?.id]);

  const choose = (row) => {
    setActiveId(null);
    row.run();
  };

  const applyFilter = () => {
    if (count === 0) return;
    setActiveId(null);
    search.showOnly();
    focusInput();
  };

  const removeChipValue = (index) => {
    const next = search.editChip(index, { keepValue: false });
    openedKey.current = { next, previous: text, chipIndex: index };
    pendingFocus.current = { textOffset: next.length };
    setActiveId(null);
    focusInput();
  };

  const onChipKeyDown = (event, index) => {
    if (event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case 'ArrowLeft':
        if (index > 0) focusBeforeChip(index - 1);
        break;
      case 'ArrowRight':
        focusBeforeChip(index + 1);
        break;
      case 'Backspace':
        if (index > 0) removeChipValue(index - 1);
        break;
      case 'Delete':
        pendingFocus.current = { chipIndex: index };
        search.removeChip(index);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    const input = event.currentTarget;
    const at = (offset) => input.selectionStart === offset && input.selectionEnd === offset;
    const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
    const previousKey = openedKey.current;
    openedKey.current = null;
    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        if (event.shiftKey) applyFilter();
        else if (activeRow) choose(activeRow);
        else search.select();
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (open) {
          event.preventDefault();
          const direction = event.key === 'ArrowDown' ? 1 : -1;
          const index = activeIndex < 0 && direction < 0 ? rows.length - 1 : (activeIndex + direction + rows.length) % rows.length;
          setActiveId(rows[index].id);
        }
        break;
      case 'Tab': {
        if (event.shiftKey) break;
        const complete = token.kind !== 'start' && !rows.some((row) => row.kind === 'value' && row.title === token.prefix);
        const row = activeRow ?? (complete ? rows.find((candidate) => candidate.kind === 'key' || candidate.kind === 'value') : null);
        if (row && (row.kind === 'key' || row.kind === 'value')) {
          event.preventDefault();
          choose(row);
        }
        break;
      }
      case 'ArrowLeft':
        if (plain && chips.length > 0 && at(0)) {
          event.preventDefault();
          focusBeforeChip(chips.length - 1);
        }
        break;
      case 'Backspace':
        if (plain && previousKey?.next === text && at(text.length)) {
          event.preventDefault();
          pendingFocus.current = { chipIndex: previousKey.chipIndex };
          setActiveId(null);
          search.setText(previousKey.previous);
        } else if (plain && chips.length > 0 && at(0)) {
          event.preventDefault();
          removeChipValue(chips.length - 1);
        }
        break;
      case 'Escape':
        event.stopPropagation();
        onLeaveInput();
        break;
      default:
    }
  };

  const matchHeading = count > 0 ? `${plural(count, 'match', 'matches')}:`
    : search.active && token.kind !== 'word' ? 'No matches:' : '';
  const concepts = count > 0 ? search.matches : search.similarTitles;

  return (
    <div>
      <div className="relative">
        <div data-testid="search-box" className="rounded-md border border-gray-500 bg-gray-900 focus-within:border-sky-300">
          <div className="flex min-h-9 flex-wrap items-center gap-1.5 px-2 py-1">
            {chips.map((chip, index) => (
              <DraftChip key={`${index}-${chip}`} chip={chip} index={index}
                problem={problems.find((candidate) => candidate.index === index)} search={search}
                catalogue={filter.catalogue} focusInput={focusInput}
                editButtonRef={(button) => { chipButtons.current[index] = button; }} onEditKeyDown={onChipKeyDown} />
            ))}
            <input
              ref={inputRef}
              role="combobox"
              type="text"
              value={text}
              onChange={(event) => {
                openedKey.current = null;
                setActiveId(null);
                search.setText(event.target.value);
              }}
              onKeyDown={onKeyDown}
              onFocus={() => setFocused(true)}
              onPointerDown={() => { openedKey.current = null; }}
              onBlur={() => { openedKey.current = null; setFocused(false); setActiveId(null); }}
              placeholder={chips.length === 0 ? 'Search or filter' : ''}
              aria-label="Search or filter the map"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={open ? dropdownId : undefined}
              aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
              autoComplete="off"
              spellCheck={false}
              className="min-w-16 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-gray-400"
            />
            {(chips.length > 0 || text !== '') && (
              <Hint label="Clear the search">
                <button type="button" aria-label="Clear the search"
                  className="rounded p-1 text-gray-300 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-300"
                  onClick={() => { setActiveId(null); search.clearDraft(); focusInput(); }}>
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </Hint>
            )}
          </div>
        </div>
        {open && (
          <div id={dropdownId} role="listbox" aria-label="Search suggestions"
            className="absolute inset-x-0 top-full z-10 max-h-[min(14rem,35dvh)] overflow-y-auto overscroll-contain rounded-md border border-gray-600 bg-gray-900 p-1 shadow-lg">
            {groups.map(({ heading, showHeading, rows: options }) => (
              <div key={heading} role="group" aria-label={heading}>
                {showHeading && <div aria-hidden="true" className="px-2 pt-1 pb-0.5 text-xs font-medium text-gray-300">{heading}</div>}
                {options.map((row) => (
                  <div key={row.id} id={optionId(row)} role="option" aria-selected={row === activeRow}
                    ref={row === activeRow ? activeOption : undefined}
                    data-kind={row.kind}
                    className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-gray-700 aria-selected:bg-gray-700"
                    onMouseDown={(event) => event.preventDefault()} onClick={() => choose(row)}>
                    <span className="max-w-3/4 shrink-0 truncate font-medium">{row.title}</span>
                    {row.detail && <span className="truncate text-xs text-gray-300">{row.detail}</span>}
                    {row.count != null && <span className="ml-auto text-xs tabular-nums text-gray-300">{row.count}</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      <FilterRow filter={filter} search={search} />
      {search.hiddenMatchCount > 0 && (
        <div data-testid="search-hidden" className="mt-2 flex flex-wrap items-center gap-1 text-xs text-gray-200">
          {plural(search.hiddenMatchCount, 'is', 'are')} hidden by the filter
          <Button type="button" variant="ghost" size="sm" className="min-h-7 px-2 text-xs hover:bg-gray-700 hover:text-white" onClick={search.showHidden}>
            Show them
          </Button>
        </div>
      )}
      <div className="mt-2">
        {search.active && (
          <div className="mb-1 flex min-h-8 items-center justify-between gap-2">
            <h3 aria-live="polite" className="text-xs font-semibold text-gray-200 tabular-nums">{matchHeading}</h3>
            <div className="flex shrink-0 gap-1.5">
              <Button type="button" variant="ghost" size="sm" className={SEARCH_ACTION_CLASS}
                disabled={search.hitCount === 0} onClick={search.select}>
                Select
              </Button>
              <Button type="button" variant="ghost" size="sm" className={SEARCH_ACTION_CLASS}
                disabled={count === 0} onClick={applyFilter}>
                Filter
              </Button>
            </div>
          </div>
        )}
        {concepts.length > 0 && <SearchResults concepts={concepts} similar={count === 0}
          schema={search.schema} goTo={search.goTo} onOpenResult={onOpenResult} />}
      </div>
    </div>
  );
}
