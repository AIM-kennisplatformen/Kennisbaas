import { useEffect, useId, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { ListTodo, History, ChevronRight, ChevronLeft } from 'lucide-react';
import { useUnfinishedNodes } from '../hooks/useUnfinishedNodes';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getLightEntityColor } from '../utils/colorUtils';
import { cn } from '../lib/utils';
import { activeKnowledgebaseContextAtom } from '../store/schemaAtom';
import { useUserSession } from '../hooks/useUserSession';
import { useChangesUnseen } from '../hooks/useChangesUnseen';
import { getCurrentEntry } from '../utils/authSession';
import { SHARED_DRAWER_GUTTER_PX, SHARED_DRAWER_MAX_WIDTH_PX } from '../utils/flowLayoutGeometry';
import { ChangesPanel } from './ChangesPanel';

/**
 * Individual todo item displaying an entity and its validation issues
 */
function TodoItem({ entity, issues, onClick, schema }) {
  const lightColor = getLightEntityColor(entity.type_name, schema);
  
  return (
    <div className="border-b border-gray-700 last:border-b-0">
      {/* Entity Header */}
      <button
        onClick={() => onClick(entity.concept_uuid, issues[0]?.field)}
        className="w-full px-4 py-3 text-left hover:bg-gray-700/50 transition-colors flex items-center justify-between gap-2 group"
      >
        <div className="flex-1 min-w-0">
          <div
            className="font-medium truncate"
            style={{ color: lightColor }}
          >
            {entity.label || 'Untitled'}
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-gray-500 group-hover:text-gray-300 transition-colors flex-shrink-0" />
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

function DrawerHandle({ active, label, children, onClick, panelId, buttonRef, unseen, indicatorId }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-describedby={unseen ? indicatorId : undefined}
      aria-expanded={active}
      aria-controls={panelId}
      onClick={onClick}
      style={{ maxHeight: 'calc((100dvh - 24px) / 2)' }}
      className={cn(
        'relative flex h-32 w-8 items-center justify-center bg-gray-500 text-white shadow-lg sm:h-40',
        'pointer-events-auto hover:bg-gray-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
        active ? 'rounded-l-lg' : 'rounded-r-lg',
      )}
    >
      <span className="absolute left-1/2 top-2 -translate-x-1/2" aria-hidden="true">
        {active ? <ChevronLeft className="size-3" /> : <ChevronRight className="size-3" />}
      </span>
      <span className="text-xs font-medium whitespace-nowrap" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}>{children}</span>
      {unseen && <span id={indicatorId} role="img" aria-label="Unseen changes from other people" className="absolute right-1 top-6 size-2 rounded-full bg-amber-300" />}
      <span className="absolute bottom-2 left-1/2 -translate-x-1/2" aria-hidden="true">
        {active ? <ChevronLeft className="size-3" /> : <ChevronRight className="size-3" />}
      </span>
    </button>
  );
}

/** A single controller and panel for unfinished work and retained activity. */
export function SharedDrawer({ onSelectNode, navigationTargets, onGoToObject, onOpenChange }) {
  const [activeTab, setActiveTab] = useState(null);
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
  const scrollRef = useRef(null);
  const readerRef = useRef(null);
  const readingCacheRef = useRef(null);
  const open = activeTab !== null;
  // The canvas learns when the drawer covers it.
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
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
    if (count === 0) setActiveTab((current) => current === 'todo' ? null : current);
  }, [count]);

  const toggle = (tab) => {
    if (activeTab === 'changes') readerRef.current?.capture();
    setActiveTab((current) => current === tab ? null : tab);
  };
  const close = () => {
    if (activeTab === 'changes') readerRef.current?.capture();
    (activeTab === 'todo' ? todoHandle.current : changesHandle.current)?.focus();
    setActiveTab(null);
  };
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
      {open && <button type="button" aria-label="Close drawer" onClick={close} className="pointer-events-auto fixed inset-0 bg-black/20" />}
      {open && (
        <aside
          id={panelId}
          aria-labelledby={headingId}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
          className="pointer-events-auto absolute inset-y-0 left-0 flex flex-col border-r border-gray-600 bg-gray-800 text-white shadow-2xl"
          style={{ width: 'var(--drawer-width)' }}
        >
          <div className="shrink-0 border-b border-gray-700 px-4 py-4 pr-10">
            <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
              {activeTab === 'todo' ? <ListTodo aria-hidden="true" className="size-5" /> : <History aria-hidden="true" className="size-5" />}
              {activeTab === 'todo' ? 'Unfinished Items' : 'Changes'}
            </h2>
            <p className="mt-1 text-sm text-gray-400">
              {activeTab === 'todo' ? `${count} node${count !== 1 ? 's' : ''} need${count === 1 ? 's' : ''} attention` : 'Activity from the last 90 days'}
            </p>
          </div>
          <div ref={scrollRef} style={activeTab === 'changes' ? { overflowAnchor: 'none' } : undefined}
            className={cn('min-h-0 flex-1 overflow-y-auto', activeTab === 'changes' && 'pr-8')}>
            {activeTab === 'todo' ? unfinishedNodes.map(({ entity, issues }) => (
              <TodoItem key={entity.concept_uuid} entity={entity} issues={issues} schema={schema} onClick={selectTodo} />
            )) : canRead ? accessError ? (
              <div role="alert" className="space-y-3 p-4 text-sm text-gray-200">
                <p>Could not load Changes.</p><p>{accessError.message}</p>
                <button type="button" onClick={retry} className="rounded border border-gray-500 px-3 py-2 hover:bg-gray-700 focus-visible:outline-2 focus-visible:outline-white">Try again</button>
              </div>
            ) : (
              <ChangesPanel key={`${context.kbId}:${context.accountId}`} kbId={context.kbId} accountId={context.accountId} kbSlug={context.kbSlug} token={account.token}
                cache={readingCacheRef.current} scrollRef={scrollRef} readerRef={readerRef} navigationTargets={navigationTargets} onGoToObject={selectChange}
                onPresented={acknowledge} onAccessError={failAccess} />
            ) : <p role="status" className="p-4 text-sm text-gray-300">Opening knowledgebase…</p>}
          </div>
        </aside>
      )}
      <div
        className="absolute top-1/2 flex flex-col gap-2 transition-transform duration-300 motion-reduce:transition-none"
        style={{ transform: `translate(${open ? 'calc(var(--drawer-width) - 32px)' : '0px'}, -50%)` }}
      >
        {count > 0 && (
          <DrawerHandle active={activeTab === 'todo'} label={activeTab === 'todo' ? 'Hide todo list' : `${count} todos`} panelId={panelId} buttonRef={todoHandle} onClick={() => toggle('todo')}>
            {activeTab === 'todo' ? 'Hide' : `${count} to-do${count !== 1 ? 's' : ''}`}
          </DrawerHandle>
        )}
        <DrawerHandle active={activeTab === 'changes'} label="Changes" panelId={panelId} buttonRef={changesHandle} onClick={() => toggle('changes')} unseen={unseen} indicatorId={unseenId}>Changes</DrawerHandle>
      </div>
    </div>
  );
}
