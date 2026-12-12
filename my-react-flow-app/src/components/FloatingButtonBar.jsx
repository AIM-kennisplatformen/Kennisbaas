import { Button } from './ui/button';
import { UndoToolbar } from './UndoToolbar';
import { ClipboardToolbar } from './ClipboardToolbar';
import { SelectionLayoutToolbar } from './SelectionLayoutToolbar';
import { HelpButton } from '../help/HelpButton';
import { Hint } from './Hint';
import './graphActionBar.css';
import { CMD_VIEW_FIT_MAP } from '../commands';
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarTrigger,
} from './ui/menubar';
import { ArrowLeftRight, ChevronDown, LogOut, Maximize } from 'lucide-react';

/**
 * FloatingButtonBar - A floating toolbar that sits on top of the graph area
 * Contains clipboard controls (when given), undo/redo, the selection layout tools and "Fit map".
 */
export function FloatingButtonBar({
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
}) {
  const handleFitMap = () => {
    if (isAnimating) return;
    dispatch(CMD_VIEW_FIT_MAP);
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
              <span>Fit map</span>
            </Button>
          </Hint>
        </div>
        {/* The larger help circle projects above and below the shared bar, like the account avatar. */}
        <HelpButton />
      </div>
    </>
  );
}
