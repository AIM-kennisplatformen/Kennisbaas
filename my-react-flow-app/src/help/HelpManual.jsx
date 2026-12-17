import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Hint } from '@/components/Hint';
import { cn } from '@/lib/utils';
import { MANUAL_TABS, sectionNumbers } from './manual';
import { CURRENT_VERSION } from './releases';
import { searchManual, searchSummary } from './search';
import { ManualSection, ReleasesPane, SearchResults } from './HelpContent';
import { PlayAll } from './HelpVideo';
import { HELP_PDF_URL, helpHref } from './helpLinks';
import { shouldFocusSearchOnOpen } from './helpShortcut';
import { SHORTCUTS } from './shortcuts';

const TABS = [...MANUAL_TABS.map(({ id, label }) => ({ id, label })), { id: 'releases', label: 'Releases' }];
const PENDING_DOT = 'bg-[oklch(55.5%_0.163_48.998)]';


// The close button's tooltip advertises Esc, so Esc must act while that
// tooltip is showing too: Radix gives Escape to the topmost layer (the tooltip),
// which hands it on.
function CloseButton({ onEscape }) {
  return (
    <Hint label="Close" combo={SHORTCUTS.close} side="bottom" onEscape={onEscape}>
      <DialogClose asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close"
          data-testid="help-manual-close"
          className="shrink-0 text-stone-600 hover:bg-stone-200 hover:text-stone-900"
        >
          <X aria-hidden="true" className="size-5" />
        </Button>
      </DialogClose>
    </Hint>
  );
}

/**
 * The manual dialog: Basics, Advanced, Teams & access, Keyboard and the
 * Releases pill. Content comes from manual.js and releases.js.
 */
export function HelpManual({ open, onOpenChange, tab, onTabChange, unseenRelease = false, onCloseAutoFocus }) {
  const [query, setQuery] = useState('');
  const tabRefs = useRef(new Map());
  const contentRef = useRef(null);
  const scrollRef = useRef(null);
  const [readingPosition, setReadingPosition] = useState(null);
  const numbers = sectionNumbers();
  const searching = query.trim() !== '';
  const results = searching ? searchManual(query) : [];

  const close = () => {
    setQuery('');
    onOpenChange(false);
  };
  // One Escape: clears a search first, otherwise closes the manual.
  const handleEscape = () => {
    if (query !== '') setQuery('');
    else close();
  };
  const activeManualTab = MANUAL_TABS.find((manualTab) => manualTab.id === tab);

  const separateUrl = helpHref(searching
    ? { tab, query }
    : readingPosition?.tab === tab ? readingPosition : { tab });

  const trackReadingPosition = useCallback((container = scrollRef.current) => {
    if (searching || !container) return;
    const top = container.getBoundingClientRect().top;
    const rows = [...container.querySelectorAll('[data-help-row], [data-help-section]')];
    const firstVisible = rows.find((element) => element.getBoundingClientRect().bottom > top + 1
      && (!element.hasAttribute('data-help-section') || tab === 'releases'));
    if (!firstVisible) return;
    const section = firstVisible.closest('[data-help-section]')?.dataset.helpSection;
    const row = firstVisible.getBoundingClientRect().top <= top + 24 ? firstVisible.dataset.helpRow : undefined;
    const next = tab === 'releases' ? { tab, row: section } : { tab, section, row };
    setReadingPosition((current) => (
      current?.tab === next.tab && current?.section === next.section && current?.row === next.row ? current : next
    ));
  }, [searching, tab]);

  // Export the committed view after tab/search changes and responsive reflow,
  // including changes that do not produce a scroll event.
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!open || searching || !container) return;
    trackReadingPosition(container);
    const observer = new ResizeObserver(() => trackReadingPosition(container));
    observer.observe(container);
    return () => observer.disconnect();
  }, [open, searching, trackReadingPosition]);
  const selectTab = (id) => {
    setQuery('');
    if (id !== tab) onTabChange(id);
  };

  const handleTabKeyDown = (event, currentId) => {
    const index = TABS.findIndex((item) => item.id === currentId);
    const nextIndex = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    const next = TABS[nextIndex];
    selectTab(next.id);
    tabRefs.current.get(next.id)?.focus();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setQuery('');
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        data-testid="help-manual"
        showCloseButton={false}
        // Keys pressed in the manual belong to the manual. Without this, a
        // keydown bubbles on to the editor's window and document listeners,
        // which treat a focused button as the canvas: Backspace on a tab would
        // offer to delete the open concept and Space would start panning.
        // Radix's own Escape handling listens in the capture phase and is not
        // affected.
        onKeyDown={(event) => event.stopPropagation()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          handleEscape();
        }}
        onOpenAutoFocus={(event) => {
          trackReadingPosition();
          if (shouldFocusSearchOnOpen()) return;
          event.preventDefault();
          contentRef.current?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        ref={contentRef}
        className="kb-paper flex h-[min(46rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-[#ddd5c8] bg-[#f7f3ed] p-0 text-stone-800 shadow-[0_10px_15px_-3px_rgb(0_0_0/0.1),0_4px_6px_-4px_rgb(0_0_0/0.1)] motion-reduce:animate-none! sm:w-[min(46rem,calc(100vw-2rem))] sm:max-w-none"
      >
        <header className="shrink-0 px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <DialogTitle className="mr-auto text-lg font-semibold leading-7 text-stone-800">
              How Kennisbaas works
            </DialogTitle>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search the manual"
                placeholder="Search the manual"
                data-testid="help-search"
                className="h-9 w-full min-w-0 rounded-md border border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] px-3 text-sm text-stone-800 shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] outline-none transition-[color,box-shadow] placeholder:text-stone-500 focus-visible:border-[#b8ad9e] focus-visible:ring-[3px] focus-visible:ring-[rgba(107,94,84,0.18)] sm:w-56 [&::-webkit-search-cancel-button]:hidden"
              />
              <CloseButton onEscape={handleEscape} />
            </div>
          </div>
          <p role="status" data-testid="help-search-status" className="sr-only">
            {searching ? searchSummary(query, results) : ''}
          </p>
          <DialogDescription className="mt-2 max-w-[64ch] text-sm leading-6 text-stone-600 max-sm:sr-only">
            Kennisbaas is a wiki and a knowledge graph in one: every concept is a card on the map and a page of text.
            Everything you change is saved and shared with your team as you go.
          </DialogDescription>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <PlayAll />
            <a href={separateUrl} target="_blank" rel="noopener noreferrer" className="rounded-sm text-stone-600 underline underline-offset-4 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-stone-500">Open in new tab</a>
            <a href={HELP_PDF_URL} download="Kennisbaas-manual.pdf" className="rounded-sm text-stone-600 underline underline-offset-4 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-stone-500">Download complete manual (PDF)</a>
          </div>
        </header>

        <div
          role="tablist"
          aria-label="Manual sections"
          className="flex shrink-0 items-center gap-1 overflow-x-auto border-y border-stone-300 px-3 py-2 sm:flex-wrap sm:overflow-visible sm:px-5"
        >
          {TABS.map((item) => {
            const current = item.id === tab;
            const selected = current && !searching;
            const isReleases = item.id === 'releases';
            return (
              <button
                key={item.id}
                ref={(element) => {
                  if (element) tabRefs.current.set(item.id, element);
                  else tabRefs.current.delete(item.id);
                }}
                type="button"
                role="tab"
                id={`help-tab-${item.id}`}
                aria-controls={searching ? undefined : 'help-tabpanel'}
                aria-selected={selected}
                tabIndex={current ? 0 : -1}
                data-testid={`help-tab-${item.id}`}
                onClick={() => selectTab(item.id)}
                onKeyDown={(event) => handleTabKeyDown(event, item.id)}
                className={cn(
                  'shrink-0 rounded-md px-3 py-2 text-sm font-medium leading-5 outline-none transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-1',
                  selected ? 'bg-stone-800 text-stone-50' : 'text-stone-600 hover:bg-stone-200 hover:text-stone-900',
                  isReleases && 'relative ml-auto rounded-full border px-3 py-1.5',
                  isReleases && (selected ? 'border-stone-800' : 'border-stone-300'),
                )}
              >
                {isReleases ? (
                  <>
                    Releases <b className="font-semibold">{CURRENT_VERSION}</b>
                    {unseenRelease && (
                      <>
                        <span className="sr-only"> (new)</span>
                        <span
                          aria-hidden="true"
                          className={cn('absolute -right-0.5 -top-0.5 size-[7px] rounded-full ring-2 ring-[#f7f3ed]', PENDING_DOT)}
                        />
                      </>
                    )}
                  </>
                ) : item.label}
              </button>
            );
          })}
        </div>

        {/* relative: screen-reader-only text inside is absolutely positioned and
            must stay inside this scroll region, or the fixed dialog itself
            becomes scrollable and can hide its own header. */}
        <div key={tab} ref={scrollRef} onScroll={(event) => trackReadingPosition(event.currentTarget)} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-5 sm:px-6">
          {searching ? (
            <SearchResults query={query} results={results} external />
          ) : (
            <div
              role="tabpanel"
              id="help-tabpanel"
              aria-labelledby={`help-tab-${tab}`}
              tabIndex={0}
              className="space-y-6 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-4 focus-visible:ring-offset-[#f7f3ed]"
            >
              {activeManualTab
                ? activeManualTab.sections.map((section) => (
                  <ManualSection
                    key={section.id}
                    section={section}
                    tab={activeManualTab}
                    external
                    number={activeManualTab.numbered ? numbers[section.id] : null}
                  />
                ))
                : <ReleasesPane external />}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
