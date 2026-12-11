import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { Search, X } from 'lucide-react';
import { Keys } from '../help/Keys';
import { SHORTCUTS } from '../help/shortcuts';
import { parseQuery } from '../search/queryLanguage';
import { problemText, termLabel, withTokenKey, withTokenValue, writeValue } from '../utils/searchDraft';
import { FilterEmptyNotice, FilterRow } from './FilterRow';
import { Hint } from './Hint';
import { Button } from './ui/button';
import { Command, CommandGroup, CommandItem, CommandList } from './ui/command';
import { Popover, PopoverAnchor, PopoverContent } from './ui/popover';

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** What a suggestion row does once chosen, and how it is told apart from the others by cmdk. */
function buildGroups(search) {
  const { token, suggestions, setText, goTo } = search;
  const groups = [];
  const complete = (text) => setText(`${text} `);
  if (suggestions.concepts.length > 0) {
    groups.push({
      heading: 'Concepts',
      rows: suggestions.concepts.map(({ entity, hidden }) => ({
        id: `concept:${entity.concept_uuid}`,
        kind: 'concept',
        title: entity.label || 'Untitled',
        detail: hidden ? 'hidden by the filter' : null,
        run: () => goTo(entity.concept_uuid),
      })),
    });
  }
  if (suggestions.keys.length > 0) {
    groups.push({
      heading: 'Keys',
      rows: suggestions.keys.map((entry) => ({
        id: `key:${entry.key}`,
        kind: 'key',
        title: entry.key,
        detail: entry.label,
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
      rows: suggestions.holding.map(({ field, count }) => ({
        id: `holding:${field.name}`,
        kind: 'holding',
        title: `${field.name} ${token.word}`,
        count,
        run: () => complete(withTokenValue(token, writeValue(token.word), field.name)),
      })),
    });
  }
  return groups;
}

function DraftChip({ chip, index, problem, search, catalogue, focusInput }) {
  const term = useMemo(() => parseQuery(chip)[0], [chip]);
  const label = term ? termLabel(term, catalogue) : chip;
  return (
    <span
      data-testid="draft-chip"
      data-problem={problem ? problem.reason : undefined}
      className={`flex shrink-0 items-center rounded-full border text-xs ${problem
        ? 'border-dashed border-amber-600 bg-amber-50 text-amber-900'
        : 'border-sky-300 bg-sky-50 text-sky-950'}`}
    >
      <button
        type="button"
        className="rounded-l-full py-0.5 pl-2 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        onClick={() => { search.editChip(index); focusInput(); }}
      >
        {label}
        {problem && <span className="ml-1 font-medium">({problemText(problem.reason)})</span>}
      </button>
      <Hint label={`Remove ${label}`}>
        <button
          type="button"
          aria-label={`Remove ${label}`}
          className="rounded-r-full py-0.5 pl-0.5 pr-1.5 outline-none hover:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-500"
          onClick={() => { search.removeChip(index); focusInput(); }}
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      </Hint>
    </span>
  );
}

/**
 * The search box and, under it, the filter row (design sections 4 and 5). Placed at the top of the part of the
 * map that the detail panel and the drawer leave free, below the identity panel's row.
 *
 * Typing highlights, `Enter` selects, a concept row goes to it, `Shift+Enter` or **Show only** makes the draft
 * the filter. Nothing here hides a concept except that last action.
 *
 * @param {object} props
 * @param {ReturnType<import('../hooks/useMapSearch').useMapSearch>} props.search
 * @param {ReturnType<import('../hooks/useMapFilter').useMapFilter>} props.filter
 * @param {number} [props.insetLeft]  Pixels at the left of the map that a panel or drawer covers.
 */
export function SearchBox({ search, filter, insetLeft = 0 }) {
  const { inputRef, chips, text, problems } = search;
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  // The first row of the list is not "chosen" until the arrow keys moved to it: Enter selects the matches.
  const [navigated, setNavigated] = useState(false);
  const cardRef = useRef(null);
  const caretAtEndRef = useRef(false);

  const groups = useMemo(() => buildGroups(search), [search]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const showList = open && focused && rows.length > 0;

  const focusInput = useCallback(() => inputRef.current?.focus(), [inputRef]);

  // After a chip became text again the caret belongs at the end of it.
  useLayoutEffect(() => {
    if (!caretAtEndRef.current) return;
    caretAtEndRef.current = false;
    const input = inputRef.current;
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }, [text, inputRef]);

  const rowById = useCallback((id) => rows.find((row) => row.id === id), [rows]);
  const choose = useCallback((id) => {
    const row = rowById(id);
    if (!row) return;
    row.run();
    setNavigated(false);
    if (row.kind === 'concept') {
      search.clearDraft();
      setOpen(false);
      inputRef.current?.blur();
    }
  }, [rowById, search, inputRef]);

  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    const input = event.currentTarget;
    switch (event.key) {
      case 'Enter':
        if (event.shiftKey) {
          event.preventDefault();
          search.showOnly();
          setOpen(false);
        } else if (!showList || !navigated) {
          event.preventDefault();
          search.select();
          setOpen(false);
        }
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (!showList) {
          event.preventDefault();
          setOpen(true);
        } else setNavigated(true);
        break;
      case 'Tab': {
        if (!showList) break;
        const completing = navigated
          ? document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute('data-value')
          : rows.find((row) => row.kind === 'key' || row.kind === 'value')?.id;
        const row = completing ? rowById(completing) : null;
        if (row && (row.kind === 'key' || row.kind === 'value')) {
          event.preventDefault();
          choose(row.id);
        }
        break;
      }
      case 'Backspace':
        if (chips.length > 0 && input.selectionStart === 0 && input.selectionEnd === 0) {
          event.preventDefault();
          caretAtEndRef.current = true;
          search.reopenLastChip();
        }
        break;
      case 'Escape':
        // The first Esc closes the list (the popover handles it); the second returns to the map, keeping the draft.
        if (!open) input.blur();
        break;
      default:
    }
  };

  // A word without a colon may still become a key (`bir` → `birth_year:`): "No concept matches" waits until the
  // word has a colon or is followed by a space.
  const lastWord = text.split(/\s/).at(-1);
  const typingWord = lastWord !== '' && !lastWord.includes(':');
  const status = (() => {
    if (!search.active) return null;
    if (search.hitCount > 0) return plural(search.hitCount, 'match', 'matches');
    return typingWord ? null : 'No concept matches';
  })();
  const flagged = problems.length > 0;

  // The ring on the map is the highlight; the sentence is for those who cannot see it.
  useEffect(() => {
    if (!focused) setNavigated(false);
  }, [focused]);

  return (
    <>
      <div
        className="pointer-events-none absolute top-[5rem] z-40 flex justify-center px-4"
        style={{ left: insetLeft, right: 0 }}
      >
        <div className="pointer-events-auto flex w-full max-w-md flex-col gap-1.5" data-testid="search-box">
          <Command
            shouldFilter={false}
            loop
            label="Search or filter the map"
            data-navigated={navigated ? '' : undefined}
            className="h-auto overflow-visible rounded-xl bg-transparent [&:not([data-navigated])_[cmdk-item][data-selected=true]]:bg-transparent"
          >
            <Popover open={showList} onOpenChange={setOpen}>
              <PopoverAnchor asChild>
                <div
                  ref={cardRef}
                  className="rounded-xl border border-slate-300 bg-white/95 shadow-lg backdrop-blur-sm"
                >
                  <div className="flex min-h-9 flex-wrap items-center gap-1.5 px-3 py-1">
                    <Search className="size-4 shrink-0 text-slate-500" aria-hidden="true" />
                    {chips.map((chip, index) => (
                      <DraftChip
                        key={`${index}-${chip}`}
                        chip={chip}
                        index={index}
                        problem={problems.find((candidate) => candidate.index === index)}
                        search={search}
                        catalogue={filter.catalogue}
                        focusInput={focusInput}
                      />
                    ))}
                    <CommandPrimitive.Input
                      ref={inputRef}
                      value={text}
                      onValueChange={(value) => { setNavigated(false); setOpen(true); search.setText(value); }}
                      onKeyDown={onKeyDown}
                      onFocus={() => { setFocused(true); setOpen(true); }}
                      onBlur={() => setFocused(false)}
                      placeholder={chips.length === 0 ? 'Search or filter' : ''}
                      aria-label="Search or filter"
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-24 flex-1 bg-transparent py-1 text-sm text-slate-900 outline-none placeholder:text-slate-500"
                    />
                    {!focused && chips.length === 0 && text === '' && <Keys combo={SHORTCUTS.search} tone="paper" />}
                    {(chips.length > 0 || text !== '') && (
                      <Hint label="Clear the search">
                        <button
                          type="button"
                          aria-label="Clear the search"
                          className="rounded-full p-1 text-slate-500 outline-none hover:text-slate-900 focus-visible:ring-2 focus-visible:ring-sky-500"
                          onClick={() => { search.clearDraft(); focusInput(); }}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </button>
                      </Hint>
                    )}
                  </div>
                  {(search.active || flagged) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200 px-3 py-1.5 text-xs text-slate-700">
                      <span role="status" aria-live="polite" data-testid="search-status" className="font-medium">
                        {status ?? ' '}
                      </span>
                      {search.hiddenMatchCount > 0 && (
                        <span data-testid="search-hidden" className="flex items-center gap-1">
                          {plural(search.hiddenMatchCount, 'more is', 'more are')} hidden by the filter
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={search.showHidden}
                          >
                            Show them
                          </Button>
                        </span>
                      )}
                      {search.active && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="ml-auto h-6 px-2 text-xs"
                          onClick={() => { search.showOnly(); setOpen(false); }}
                        >
                          Show only
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </PopoverAnchor>
              <PopoverContent
                align="start"
                sideOffset={6}
                className="w-(--radix-popover-trigger-width) p-0"
                onOpenAutoFocus={(event) => event.preventDefault()}
                onCloseAutoFocus={(event) => event.preventDefault()}
                // A click on the box itself, or on the page the list opened over, never takes the cursor away.
                onMouseDown={(event) => event.preventDefault()}
                onInteractOutside={(event) => {
                  if (cardRef.current?.contains(event.target)) event.preventDefault();
                }}
              >
                <CommandList className="max-h-72">
                  {groups.map((group) => (
                    <CommandGroup key={group.heading} heading={group.heading}>
                      {group.rows.map((row) => (
                        <CommandItem
                          key={row.id}
                          value={row.id}
                          data-kind={row.kind}
                          className="hover:bg-accent"
                          onSelect={() => choose(row.id)}
                        >
                          <span className="truncate font-medium">{row.title}</span>
                          {row.detail && <span className="truncate text-xs text-muted-foreground">{row.detail}</span>}
                          {row.count != null && (
                            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{row.count}</span>
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ))}
                </CommandList>
              </PopoverContent>
            </Popover>
          </Command>
          <FilterRow filter={filter} search={search} />
        </div>
      </div>
      <FilterEmptyNotice filter={filter} />
    </>
  );
}
