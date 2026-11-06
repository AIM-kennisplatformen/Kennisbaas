import { useState } from 'react';
import { ListTodo, ChevronRight, ChevronLeft } from 'lucide-react';
import { useUnfinishedNodes } from '../hooks/useUnfinishedNodes';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { getLightEntityColor } from '../utils/colorUtils';
import { cn } from '../lib/utils';
import { Hint } from './Hint';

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
            onClick={() => onClick(entity.concept_uuid, issue.field)}
            className="text-sm pl-3 py-1 rounded cursor-pointer transition-colors border-l-2 border-gray-500 text-gray-300 hover:bg-gray-700/50 hover:text-white"
          >
            {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Tab button - sticks out when closed, folds inside when open
 */
function TodoTabButton({ count, isOpen, onClick, drawerWidth = 300 }) {
  const [tipOpen, setTipOpen] = useState(false);
  // The drawer panel is translated -100% when closed, so we need to compensate:
  // - When closed: panel at translateX(-300px), so tab at left: 300 appears at screen position 0
  // - When open: panel at translateX(0), so tab at left: 268 appears at right edge of drawer
  const tabLeft = isOpen ? drawerWidth - 32 : drawerWidth;

  return (
    <Hint
      label="Unfinished concepts and what they still need"
      // Only while the list is closed: open, the button hides it.
      describes={!isOpen}
      side="right"
      open={tipOpen && !isOpen}
      onOpenChange={setTipOpen}
    >
    <button
      onClick={onClick}
      className={cn(
        "absolute top-1/2 -translate-y-1/2 z-50 flex items-center justify-center",
        "bg-gray-500 text-white shadow-lg",
        "transition-all duration-300 ease-out",
        // Both states: same height (40 = 160px height for good icon+text fit)
        "h-40 w-8",
        isOpen
          // When open: tab is at the right edge of the drawer, folded appearance
          ? "rounded-l-lg"
          // When closed: tab sticks out from left edge, rounded on right
          : "rounded-r-lg"
      )}
      style={{ left: `${tabLeft}px` }}
      aria-label={isOpen ? 'Hide todo list' : `${count} todos`}
    >
      {/* Top arrow indicating direction */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2">
        {isOpen ? (
          <ChevronLeft className="w-3 h-3 text-white" />
        ) : (
          <ChevronRight className="w-3 h-3 text-white" />
        )}
      </div>
      
      {/* Label */}
      <div
        className="flex items-center justify-center"
        style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
      >
        <span className="text-xs font-medium whitespace-nowrap">
          {isOpen ? 'Hide' : `${count} to-do${count !== 1 ? 's' : ''}`}
        </span>
      </div>
      
      {/* Bottom arrow indicating direction */}
      <div className="absolute bottom-2 left-1/2 -translate-x-1/2">
        {isOpen ? (
          <ChevronLeft className="w-3 h-3 text-white" />
        ) : (
          <ChevronRight className="w-3 h-3 text-white" />
        )}
      </div>
    </button>
    </Hint>
  );
}

/**
 * Main TodoDrawer component - collapsible drawer showing unfinished nodes
 */
export function TodoDrawer({ onSelectNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const { unfinishedNodes, count } = useUnfinishedNodes();
  const { schema } = useSchemaDiscovery();
  
  const handleItemClick = (nodeId, fieldToFocus) => {
    onSelectNode?.(nodeId, fieldToFocus);
    // Collapse drawer after selection
    setIsOpen(false);
  };
  
  // Don't render if no unfinished nodes
  if (count === 0) {
    return null;
  }
  
  const DRAWER_WIDTH = 300;
  
  return (
    <div className="fixed inset-y-0 left-0 z-40 pointer-events-none">
      {/* Backdrop - subtle overlay when open */}
      <div
        className={cn(
          "absolute inset-0 bg-black/20 transition-opacity duration-300 pointer-events-auto",
          isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => setIsOpen(false)}
      />
      
      {/* Drawer Panel */}
      <div
        className={cn(
          "absolute inset-y-0 left-0 bg-gray-800 shadow-2xl",
          "flex flex-col pointer-events-auto",
          "transition-transform duration-300 ease-out",
          isOpen ? "translate-x-0" : "-translate-x-full"
        )}
        style={{ width: DRAWER_WIDTH }}
      >
        {/* Tab Button - always rendered inside drawer panel, animates with it */}
        <div className="pointer-events-auto">
          <TodoTabButton
            count={count}
            isOpen={isOpen}
            onClick={() => setIsOpen(!isOpen)}
            drawerWidth={DRAWER_WIDTH}
          />
        </div>
        
        {/* Header */}
        <div className="px-4 py-4 border-b border-gray-700 flex-shrink-0">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <ListTodo className="w-5 h-5" />
            Unfinished Items
          </h2>
          <p className="text-sm text-gray-400 mt-1">
            {count} node{count !== 1 ? 's' : ''} need{count === 1 ? 's' : ''} attention
          </p>
        </div>
        
        {/* Content - Scrollable list */}
        <div className="flex-1 overflow-y-auto">
          {unfinishedNodes.map(({ entity, issues }) => (
            <TodoItem
              key={entity.concept_uuid}
              entity={entity}
              issues={issues}
              schema={schema}
              onClick={handleItemClick}
            />
          ))}
        </div>
        
        {/* Right edge border - but not where the tab is */}
        <div className="absolute top-0 right-0 bottom-0 w-px bg-gray-600" />
      </div>
    </div>
  );
}
