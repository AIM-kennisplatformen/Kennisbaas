import { Fragment, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Keys } from './Keys';
import { MANUAL_TABS, sectionNumbers } from './manual';
import { parseInline } from './markup';
import { CURRENT_VERSION, OPEN_RELEASES, RELEASES, formatReleaseDate } from './releases';
import { searchManual } from './search';
import { SHORTCUTS } from './shortcuts';

const TABS = [...MANUAL_TABS.map(({ id, label }) => ({ id, label })), { id: 'releases', label: 'Releases' }];
const ROLE_LABELS = { admin: 'Admins', owner: 'Team owners' };
const PENDING_DOT = 'bg-[oklch(55.5%_0.163_48.998)]';

function Markup({ text }) {
  return parseInline(text).map((segment, index) => {
    const key = `${segment.type}-${index}`;
    if (segment.type === 'ui') return <strong key={key} className="font-semibold text-stone-800">{segment.value}</strong>;
    if (segment.type === 'keys') return <Keys key={key} combo={segment.keys} className="mx-0.5" />;
    if (segment.type === 'code') {
      return (
        <code key={key} className="rounded-md border border-[#e6dfd3] bg-[#fbf8f3] px-1 font-mono text-[0.8125rem] text-stone-800">
          {segment.value}
        </code>
      );
    }
    return <Fragment key={key}>{segment.value}</Fragment>;
  });
}

function RolePills({ roles = [] }) {
  return roles.map((role) => (
    <span
      key={role}
      className="ml-2 inline-flex rounded-full bg-[oklch(95%_0.052_163.051)] px-2 py-0.5 align-middle text-xs font-normal leading-4 text-[oklch(50.8%_0.118_165.612)]"
    >
      {ROLE_LABELS[role]}
    </span>
  ));
}

function ManualRow({ row, divided = true }) {
  return (
    <div
      data-testid={`help-row-${row.id}`}
      className={cn(
        'grid gap-1 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4',
        divided && 'border-t border-[#e6dfd3] first:border-t-0 first:pt-0',
      )}
    >
      <dt className="text-sm font-semibold leading-6 text-stone-800">
        <Markup text={row.term} />
        <RolePills roles={row.roles} />
      </dt>
      <dd className="m-0 min-w-0 text-sm leading-6 text-stone-700">
        <Markup text={row.body} />
      </dd>
    </div>
  );
}

function ManualSection({ section, number }) {
  const headingId = `help-section-${section.id}`;
  return (
    <section aria-labelledby={headingId} className="border-t border-[#e6dfd3] pt-5 first:border-t-0 first:pt-0">
      <h3 id={headingId} className="mb-3 text-base font-semibold leading-6 text-stone-800">
        {number ? `${number} · ${section.title}` : section.title}
        <RolePills roles={section.roles} />
      </h3>
      <dl className="m-0">
        {section.rows.map((row) => <ManualRow key={row.id} row={row} />)}
      </dl>
    </section>
  );
}

function ReleaseSection({ release }) {
  const headingId = `help-release-heading-${release.version}`;
  return (
    <section data-testid={`help-release-${release.version}`} aria-labelledby={headingId}>
      <h3 id={headingId} className="text-base font-semibold leading-6 text-stone-800">
        {`${release.version} · ${formatReleaseDate(release.date)} · ${release.title}`}
      </h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-stone-700 marker:text-stone-400">
        {release.changes.map((change) => <li key={change}><Markup text={change} /></li>)}
      </ul>
    </section>
  );
}

function ReleasesPane() {
  const open = RELEASES.slice(0, OPEN_RELEASES);
  const folded = RELEASES.slice(OPEN_RELEASES);
  return (
    <div className="space-y-6">
      <p className="max-w-[64ch] text-sm leading-6 text-stone-600">
        What changed, for people who use Kennisbaas. New controls, changed behaviour and fixed annoyances; nothing
        under the bonnet. The newest releases are open; older ones fold away below.
      </p>
      {open.map((release) => <ReleaseSection key={release.version} release={release} />)}
      {folded.length > 0 && (
        <details data-testid="help-earlier-releases" className="group border-t border-[#e6dfd3] pt-4">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium text-stone-600 outline-none hover:text-stone-900 focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            {`Earlier releases · ${folded.at(-1).version} to ${folded[0].version}`}
          </summary>
          <div className="mt-5 space-y-6">
            {folded.map((release) => <ReleaseSection key={release.version} release={release} />)}
          </div>
        </details>
      )}
    </div>
  );
}

function SearchResults({ query }) {
  const results = searchManual(query);
  return (
    <div data-testid="help-search-results">
      <p role="status" className="mb-3 text-sm leading-6 text-stone-600">
        {results.length === 0
          ? `Nothing matches “${query.trim()}”. Try a shorter word.`
          : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`}
      </p>
      {results.map(({ tab, section, row }) => (
        <div key={row.id} className="border-t border-[#e6dfd3] pt-3">
          <p className="text-xs leading-4 text-stone-600">{`${tab.label} · ${section.title}`}</p>
          <dl className="m-0">
            <ManualRow row={row} divided={false} />
          </dl>
        </div>
      ))}
    </div>
  );
}

function CloseButton() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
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
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6} className="flex items-center gap-2">
        <span>Close</span>
        <Keys combo={SHORTCUTS.close} tone="tooltip" />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The manual dialog: Basics, Advanced, Teams & access, Keyboard and the
 * Releases pill. Content comes from manual.js and releases.js.
 */
export function HelpManual({ open, onOpenChange, tab, onTabChange, unseenRelease = false, onCloseAutoFocus }) {
  const [query, setQuery] = useState('');
  const tabRefs = useRef(new Map());
  const numbers = sectionNumbers();
  const searching = query.trim() !== '';
  const activeManualTab = MANUAL_TABS.find((manualTab) => manualTab.id === tab);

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
          if (query !== '') {
            event.preventDefault();
            setQuery('');
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        className="kb-paper flex h-[min(46rem,calc(100dvh-2rem))] w-[calc(100vw-2rem)] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-[#ddd5c8] bg-[#f7f3ed] p-0 text-stone-800 shadow-[0_10px_15px_-3px_rgb(0_0_0/0.1),0_4px_6px_-4px_rgb(0_0_0/0.1)] motion-reduce:animate-none! sm:w-[min(46rem,calc(100vw-2rem))] sm:max-w-none"
      >
        <header className="shrink-0 px-4 pt-5 pb-3 sm:px-6">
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
                className="h-9 w-full min-w-0 rounded-md border border-[#d4cdc2] bg-[rgba(247,243,237,0.88)] px-3 text-sm text-stone-800 shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] outline-none transition-[color,box-shadow] placeholder:text-stone-500 focus-visible:border-[#b8ad9e] focus-visible:ring-[3px] focus-visible:ring-[rgba(107,94,84,0.18)] sm:w-56"
              />
              <CloseButton />
            </div>
          </div>
          <DialogDescription className="mt-2 max-w-[64ch] text-sm leading-6 text-stone-600">
            Kennisbaas is a wiki and a knowledge graph in one: every concept is a card on the map and a page of text.
            Everything you change is saved and shared with your team as you go.
          </DialogDescription>
        </header>

        <div
          role="tablist"
          aria-label="Manual sections"
          className="flex shrink-0 flex-wrap items-center gap-1 border-y border-stone-300 px-3 py-2 sm:px-5"
        >
          {TABS.map((item) => {
            const selected = item.id === tab;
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
                aria-controls="help-tabpanel"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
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

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-5 sm:px-6">
          {searching ? (
            <SearchResults query={query} />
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
                    number={activeManualTab.numbered ? numbers[section.id] : null}
                  />
                ))
                : <ReleasesPane />}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
