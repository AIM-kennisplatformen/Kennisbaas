import { Button } from './ui/button';
import { UndoToolbar } from './UndoToolbar';
import { ClipboardToolbar } from './ClipboardToolbar';
import { SelectionLayoutToolbar } from './SelectionLayoutToolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { LAYOUT_BUSY_MESSAGE, LAYOUT_UNAVAILABLE_TOOLTIP } from '../utils/graphHistoryText';
import { HelpButton } from '../help/HelpButton';
import { Hint } from './Hint';
import './graphActionBar.css';
import {
  CMD_VIEW_FIT_MAP,
  CMD_NAV_DESELECT_ALL,
  CMD_NAV_CLOSE_DETAIL_PANEL,
} from '../commands';
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
} from './ui/menubar';
import { ArrowLeftRight, ChevronDown, LogOut, Maximize, Sparkles } from 'lucide-react';

/**
 * FloatingButtonBar - A floating toolbar that sits on top of the graph area
 * Contains clipboard controls (when given), undo/redo, "Fit Map" and "Layout".
 * `onNotify(text)` shows a neutral message in the undo toolbar's live region.
 */
export function FloatingButtonBar({
  onFcoseLayout,
  dispatch,
  identityPanel = null,
  teamSlug,
  onSwitchTeam,
  onLogout,
  presence = null,
  isAnimating = false,
  history = null,
  clipboard = null,
  layoutTools = null,
  historyFeedback = null,
  onNotify = null,
}) {
  const handleFitMap = () => {
    if (isAnimating) return;
    dispatch(CMD_VIEW_FIT_MAP);
  };

  // Editing is paused when the history says so; a bar without history has nothing that can pause it.
  const editable = history?.canUserMutate !== false;
  const layoutAvailable = editable && !isAnimating;

  const handleCleanupLayout = () => {
    if (!layoutAvailable) return;
    onFcoseLayout?.({
      // Deselect + close panel (same prep as Fit Map, but without fitView —
      // the fcose layout algorithm handles its own viewport animation).
      // Only once the layout runs: a refused layout changes nothing.
      onStart: () => {
        dispatch(CMD_NAV_DESELECT_ALL);
        dispatch(CMD_NAV_CLOSE_DETAIL_PANEL);
      },
      onBusy: () => onNotify?.(LAYOUT_BUSY_MESSAGE),
    });
  };

  return (
    <>
      <div
        className="absolute right-6 top-6 z-50 flex items-start gap-3"
        style={{ pointerEvents: 'auto' }}
      >
        {identityPanel || (
          <div
            data-testid="team-badge"
            className="rounded-xl border border-slate-300 bg-white/95 shadow-lg backdrop-blur-sm"
          >
          <Menubar className="h-auto border-0 bg-transparent p-0 shadow-none">
            <MenubarMenu>
              <MenubarTrigger
                data-testid="team-menu-trigger"
                className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-slate-800"
              >
                <span className="max-w-[16rem] truncate">Knowledge base: {teamSlug}</span>
                <ChevronDown className="size-4 text-slate-500" />
              </MenubarTrigger>
              <MenubarContent align="end" sideOffset={10} className="min-w-48">
                <MenubarItem data-testid="switch-team-button" onSelect={onSwitchTeam}>
                  <ArrowLeftRight className="size-4" />
                  <span>Switch knowledge base</span>
                </MenubarItem>
                <MenubarSeparator />
                <MenubarItem data-testid="auth-logout-button" onSelect={onLogout} variant="destructive">
                  <LogOut className="size-4" />
                  <span>Log out</span>
                </MenubarItem>
              </MenubarContent>
            </MenubarMenu>
          </Menubar>
          </div>
        )}
        {presence}
      </div>

      <div
        data-testid="floating-action-toolbar"
        role="group"
        aria-label="Graph actions"
        className="graph-action-bar"
      >
        {clipboard && <ClipboardToolbar clipboard={clipboard} />}
        {history && <UndoToolbar history={history} feedback={historyFeedback} dispatch={dispatch} />}
        {layoutTools && <SelectionLayoutToolbar layoutTools={layoutTools} />}
        <div data-action-section="" role="group" aria-label="View controls" className="graph-action-section">
          {/* Fit Map Button */}
          <Hint label="Show the whole map" detail="Also closes the open concept and clears the selection" describes>
            <Button
              onClick={handleFitMap}
              variant="ghost"
              className="graph-action-button"
              aria-disabled={isAnimating}
            >
              <Maximize className="w-4 h-4" />
              <span>Fit Map</span>
            </Button>
          </Hint>
          {onFcoseLayout && <Tooltip>
            <TooltipTrigger asChild>
              <span data-testid="layout-trigger" className="inline-flex">
                <Button
                  type="button"
                  variant="outline"
                  data-testid="cleanup-layout-button"
                  className="graph-action-button"
                  onClick={handleCleanupLayout}
                  aria-disabled={!layoutAvailable}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{isAnimating ? 'Animating…' : 'Clean-up layout'}</span>
                </Button>
              </span>
            </TooltipTrigger>
            {!editable && <TooltipContent side="top" sideOffset={8}>{LAYOUT_UNAVAILABLE_TOOLTIP}</TooltipContent>}
          </Tooltip>}
        </div>
        {/* The larger help circle projects above and below the shared bar, like the account avatar. */}
        <HelpButton />
      </div>
    </>
  );
}
