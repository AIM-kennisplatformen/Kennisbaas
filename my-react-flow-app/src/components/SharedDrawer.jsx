import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { ListTodo, History, Search, ChevronRight, ChevronLeft } from 'lucide-react';
import { useUnfinishedNodes } from '../hooks/useUnfinishedNodes';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getLightEntityColor } from '../utils/colorUtils';
import { cn } from '../lib/utils';
import { activeKnowledgebaseContextAtom } from '../store/schemaAtom';
import { hitIdsAtom } from '../store/searchAtoms';
import { useUserSession } from '../hooks/useUserSession';
import { useChangesUnseen } from '../hooks/useChangesUnseen';
import { useDrawerItemReveal } from '../hooks/useDrawerItemReveal';
import { getCurrentEntry } from '../utils/authSession';
import { SHARED_DRAWER_GUTTER_PX, SHARED_DRAWER_MAX_WIDTH_PX } from '../utils/flowLayoutGeometry';
import { SHORTCUTS } from '../help/shortcuts';
import { ChangesPanel } from './ChangesPanel';
import { Hint } from './Hint';
import { SearchPanel } from './SearchPanel';

const DRAWER_TABS = ['todo', 'changes', 'search'];
const ACTIVITY_TABS = DRAWER_TABS.slice(0, 2);
const TAB_ICONS = { todo: ListTodo, changes: History, search: Search };
const TAB_TITLES = { todo: 'Unfinished items', changes: 'Changes', search: 'Search and filter' };
const TAB_HUES = { todo: 0, changes: 140, search: 215 };
const NO_HITS = new Set();

/**
 * Individual todo item displaying an entity and its validation issues
 */
function TodoItem({ entity, issues, onClick, schema }) {
  const lightColor = getLightEntityColor(entity.type_name, schema);
  
  return (
    <div data-drawer-item className="border-b border-gray-700 last:border-b-0">
      {/* Entity Header */}
      <button
        onClick={() => onClick(entity.concept_uuid, issues[0]?.field)}
        className="w-full px-4 py-3 text-left hover:bg-gray-700/50 transition-colors flex items-center"
      >
        <div className="flex-1 min-w-0">
          <div
            className="font-medium truncate"
            style={{ color: lightColor }}
          >
            {entity.label || 'Untitled'}
          </div>
        </div>
      </button>
      
      {/* Issue List */}
      <ul className="px-4 pb-3 space-y-1">
        {issues.map((issue, idx) => (
          <li
            key={idx}
            className="text-sm border-l-2 border-gray-500 text-gray-300"
          >
            <button type="button" onClick={() => onClick(entity.concept_uuid, issue.field)} className="w-full rounded px-3 py-1 text-left hover:bg-gray-700/50 hover:text-white focus-visible:outline-2 focus-visible:outline-white">
              {issue.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DrawerHandle({ active, variant, label, hint = null, combo, children, onClick, panelId, buttonRef, indicator, indicatorId, tabCount }) {
  const [tipOpen, setTipOpen] = useState(false);
  const search = variant === 'search';
  const chevronClass = search ? 'shrink-0' : 'absolute left-1/2 -translate-x-1/2';
  const button = (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-describedby={indicator ? indicatorId : undefined}
      aria-expanded={active}
      aria-controls={panelId}
      data-testid={variant === 'search' ? 'search-handle' : undefined}
      onClick={onClick}
      style={{ '--drawer-hue': TAB_HUES[variant], maxHeight: `calc((100dvh - 24px) / ${tabCount})`, transform: `translateX(${active ? 'calc(var(--drawer-width) - 32px)' : '0px'})` }}
      className={cn(
        'relative flex w-8 items-center justify-center text-white shadow-lg transition-transform duration-300 motion-reduce:transition-none',
        search ? 'h-32 flex-col gap-2' : 'h-24',
        'pointer-events-auto cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
        'bg-[hsl(var(--drawer-hue)_14%_40%)] hover:bg-[hsl(var(--drawer-hue)_14%_35%)]',
        active ? 'rounded-l-lg' : 'rounded-r-lg',
      )}
    >
      <span className={cn(chevronClass, !search && 'top-2')} aria-hidden="true">
        {active ? <ChevronLeft className="size-3" /> : <ChevronRight className="size-3" />}
      </span>
      <span className="text-xs font-medium whitespace-nowrap" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>{children}</span>
      {indicator && <span id={indicatorId} role="img" aria-label={indicator} className="absolute right-1 top-6 size-2 rounded-full bg-amber-300" />}
      <span className={cn(chevronClass, !search && 'bottom-2')} aria-hidden="true">
        {active ? <ChevronLeft className="size-3" /> : <ChevronRight className="size-3" />}
      </span>
    </button>
  );
  if (!hint) return button;
  return (
    // Only while the panel is closed: open, the handle hides it.
    <Hint label={hint} combo={combo} describes={!combo && !active} side="right" open={tipOpen && !active} onOpenChange={setTipOpen}>
      {button}
    </Hint>
  );
}

/** One left-edge drawer for unfinished work, retained activity and map search. */
export function SharedDrawer({ onSelectNode, navigationTargets, onGoToObject, onOpenChange, search, filter, openConceptId, searchControlRef }) {
  const [activeTab, setActiveTab] = useState(null);
  const [previousConceptId, setPreviousConceptId] = useState(openConceptId);
  if (previousConceptId !== openConceptId) {
    setPreviousConceptId(openConceptId);
    if (openConceptId != null && activeTab === 'search') setActiveTab(null);
  }
  const [renderedTabs, setRenderedTabs] = useState([]);
  const [readingKey, setReadingKey] = useState(0);
  const { unfinishedNodes, count } = useUnfinishedNodes();
  const { schema } = useSchemaDiscovery();
  const context = useAtomValue(activeKnowledgebaseContextAtom);
  const account = useUserSession();
  const entry = getCurrentEntry(context?.kbSlug);
  const panelId = useId();
  const headingId = useId();
  const unseenId = useId();
  const todoHandle = useRef(null);
  const changesHandle = useRef(null);
  const searchHandle = useRef(null);
  const searchAside = useRef(null);
  const noticesRef = useRef(null);
  const scrollRef = useRef(null);
  const todoScrollRef = useRef(null);
  const readerRef = useRef(null);
  const readingCacheRef = useRef(null);
  const open = activeTab !== null;
  const tabs = search ? DRAWER_TABS : ACTIVITY_TABS;
  const searchInput = search?.inputRef;
  const filterCount = filter?.terms.length > 0 ? `${filter.shownIds.size} of ${filter.subsetIds.size}` : null;
  const setHitIds = useSetAtom(hitIdsAtom);
  const hitIds = activeTab === 'search' ? search.hitIds : NO_HITS;
  useLayoutEffect(() => {
    setHitIds((previous) => {
      if (previous.size !== hitIds.size) return hitIds;
      for (const id of hitIds) if (!previous.has(id)) return hitIds;
      return previous;
    });
  }, [hitIds, setHitIds]);
  useLayoutEffect(() => () => setHitIds(NO_HITS), [setHitIds]);
  // The canvas learns when the drawer covers it.
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  useDrawerItemReveal(activeTab === 'search' ? null : activeTab, activeTab === 'todo' ? todoScrollRef : scrollRef, todoHandle, changesHandle, searchHandle);
  useLayoutEffect(() => {
    if (activeTab === 'search') searchInput.current?.focus({ preventScroll: true });
  }, [activeTab, searchInput]);
  const canRead = context?.kbId && context.accountId && account?.userId
    && context.accountId === account.userId && entry?.kbId === context.kbId
    && entry.accountId === context.accountId;
  const identity = canRead ? JSON.stringify([context.kbId, context.accountId]) : null;
  if (readingCacheRef.current?.identity !== identity) readingCacheRef.current = { identity };
  const { unseen, acknowledge, failAccess, retry, accessError } = useChangesUnseen({
    kbId: context?.kbId, accountId: context?.accountId, kbSlug: context?.kbSlug, token: account?.token, enabled: Boolean(canRead),
  });
  if (accessError) readingCacheRef.current = { identity };

  useEffect(() => {
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 300;
    const timers = renderedTabs.filter((tab) => tab !== activeTab).map((tab) => setTimeout(() => {
      setRenderedTabs((current) => current.filter((retained) => retained !== tab));
    }, duration));
    return () => timers.forEach(clearTimeout);
  }, [activeTab, renderedTabs]);

  const activate = (tab) => {
    if (activeTab === 'changes') readerRef.current?.capture();
    setRenderedTabs((current) => current.includes(tab) ? current : [...current, tab]);
    if (tab === 'changes') setReadingKey((current) => current + 1);
    setActiveTab(tab);
  };
  useImperativeHandle(searchControlRef, () => ({
    openSearch() {
      if (activeTab === 'search') searchInput.current?.focus({ preventScroll: true });
      else activate('search');
    },
  }));
  const close = () => {
    if (activeTab === 'changes') readerRef.current?.capture();
    const handle = activeTab === 'todo' ? todoHandle : activeTab === 'search' ? searchHandle : changesHandle;
    handle.current?.focus({ preventScroll: true });
    setActiveTab(null);
  };
  const toggle = (tab) => { if (activeTab === tab) close(); else activate(tab); };
  const selectTodo = (nodeId, field) => {
    onSelectNode?.(nodeId, field);
    close();
  };
  const selectChange = (target) => {
    if (!canRead || !onGoToObject?.(target)) return false;
    close();
    return true;
  };

  return (
    <div className="pointer-events-none fixed inset-y-0 left-0 z-40" style={{ '--drawer-width': `min(${SHARED_DRAWER_MAX_WIDTH_PX}px, calc(100vw - ${SHARED_DRAWER_GUTTER_PX}px))` }}>
      {open && activeTab !== 'search' && <button type="button" aria-label="Close drawer" onClick={close} className="pointer-events-auto fixed inset-0 bg-black/20" />}
      {tabs.map((tab) => {
        const active = activeTab === tab;
        const Icon = TAB_ICONS[tab];
        return <aside key={tab}
          id={`${panelId}-${tab}`}
          ref={tab === 'search' ? searchAside : undefined}
          tabIndex={tab === 'search' ? -1 : undefined}
          aria-labelledby={`${headingId}-${tab}`}
          aria-hidden={!active}
          inert={!active}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.stopPropagation();
              if (!event.repeat) close();
            }
          }}
          className={cn('shared-drawer-panel absolute inset-y-0 left-0 flex flex-col border-r border-gray-600 bg-(--drawer-panel) text-white shadow-2xl transition-transform duration-300 motion-reduce:transition-none', active && 'pointer-events-auto')}
          style={{ '--drawer-panel': `hsl(${TAB_HUES[tab]} 30% 15%)`, width: 'var(--drawer-width)', transform: active ? 'none' : 'translateX(-100%)', zIndex: active ? 2 : 1 }}
        >
          <div className="shrink-0 border-b border-gray-700 px-4 py-4 pr-10">
            <h2 id={`${headingId}-${tab}`} className="flex items-center gap-2 text-lg font-semibold">
              <Icon aria-hidden="true" className="size-5" />
              {TAB_TITLES[tab]}
            </h2>
            {tab === 'todo' && <p className="mt-1 text-sm text-gray-400">
              {`${count} node${count !== 1 ? 's' : ''} need${count === 1 ? 's' : ''} attention`}
            </p>}
          </div>
          {tab === 'search' ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-10 py-3">
              {renderedTabs.includes(tab) && <SearchPanel search={search} filter={filter}
                onLeaveInput={() => searchAside.current.focus({ preventScroll: true })} onOpenResult={close} />}
            </div>
          ) : <>
          <div ref={tab === 'changes' ? noticesRef : undefined} className="shrink-0" />
          <div ref={tab === 'todo' ? todoScrollRef : scrollRef} style={tab === 'changes' ? { overflowAnchor: 'none' } : undefined}
            className="min-h-0 flex-1 overflow-y-auto">
            {!renderedTabs.includes(tab) ? null : tab === 'todo' ? count === 0
              ? <p role="status" className="p-4 text-sm text-gray-300">No unfinished items.</p>
              : unfinishedNodes.map(({ entity, issues }) => (
                <TodoItem key={entity.concept_uuid} entity={entity} issues={issues} schema={schema} onClick={selectTodo} />
              )) : canRead ? accessError ? (
              <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
                <p>Could not load changes.</p><p>{accessError.message}</p>
                <button type="button" onClick={retry} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
              </div>
            ) : (
              <ChangesPanel key={`${context.kbId}:${context.accountId}:${readingKey}`} active={active} kbId={context.kbId} accountId={context.accountId} kbSlug={context.kbSlug} token={account.token}
                cache={readingCacheRef.current} scrollRef={scrollRef} readerRef={readerRef} noticesRef={noticesRef} navigationTargets={navigationTargets} onGoToObject={selectChange}
                onPresented={(snapshot) => { if (active) acknowledge(snapshot); }} onAccessError={failAccess} />
            ) : <p role="status" className="p-4 text-sm text-gray-300">Opening knowledgebase…</p>}
          </div>
          </>}
        </aside>;
      })}
      <div className="absolute top-1/2 z-[3] flex -translate-y-1/2 flex-col gap-2">
        <DrawerHandle active={activeTab === 'todo'} variant="todo" label={activeTab === 'todo' ? 'Hide todo list' : `${count} todos`} hint="Unfinished concepts and what they still need" panelId={`${panelId}-todo`} buttonRef={todoHandle} tabCount={tabs.length} onClick={() => toggle('todo')}>
          {activeTab === 'todo' ? 'Hide' : `${count} to-do${count !== 1 ? 's' : ''}`}
        </DrawerHandle>
        <DrawerHandle active={activeTab === 'changes'} variant="changes" label="Changes" panelId={`${panelId}-changes`} buttonRef={changesHandle} tabCount={tabs.length} onClick={() => toggle('changes')} indicator={unseen ? 'Unseen changes from other people' : null} indicatorId={unseenId}>
          {activeTab === 'changes' ? 'Hide' : 'Changes'}
        </DrawerHandle>
        {search && <DrawerHandle active={activeTab === 'search'} variant="search"
          label={activeTab === 'search' ? 'Hide search' : filterCount ? `Search and filter: ${filterCount} shown` : 'Search and filter'}
          hint="Search and filter" combo={SHORTCUTS.search} panelId={`${panelId}-search`} buttonRef={searchHandle} tabCount={tabs.length}
          onClick={() => toggle('search')}>
          {activeTab === 'search' ? 'Hide' : filterCount ?? 'Search'}
        </DrawerHandle>}
      </div>
    </div>
  );
}
