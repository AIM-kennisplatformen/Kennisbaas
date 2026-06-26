import { Button } from './ui/button';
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
import { ArrowLeftRight, ChevronDown, LogOut, Maximize, RotateCcw, Sparkles } from 'lucide-react';

/**
 * FloatingButtonBar - A floating toolbar that sits on top of the graph area
 * Contains "Fit Map" and "Layout" buttons
 */
export function FloatingButtonBar({
  onFcoseLayout,
  dispatch,
  teamSlug,
  onSwitchTeam,
  onLogout,
  presence = null,
  isAnimating = false,
  deleteConfirmSkipped = false,
  onReenableDeleteConfirm,
}) {
  const handleFitMap = () => {
    dispatch(CMD_VIEW_FIT_MAP);
  };

  const handleCleanupLayout = () => {
    // Deselect + close panel (same prep as Fit Map, but without fitView —
    // the fcose layout algorithm handles its own viewport animation)
    dispatch(CMD_NAV_DESELECT_ALL);
    dispatch(CMD_NAV_CLOSE_DETAIL_PANEL);
    onFcoseLayout?.();
  };

  return (
    <>
      <div
        className="absolute right-6 top-6 z-50 flex items-start gap-3"
        style={{ pointerEvents: 'auto' }}
      >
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
                <span className="max-w-[16rem] truncate">Team: {teamSlug}</span>
                <ChevronDown className="size-4 text-slate-500" />
              </MenubarTrigger>
              <MenubarContent align="end" sideOffset={10} className="min-w-48">
                {deleteConfirmSkipped && (
                  <>
                    <MenubarItem
                      data-testid="reenable-delete-confirm-button"
                      onSelect={onReenableDeleteConfirm}
                    >
                      <RotateCcw className="size-4" />
                      <span>Re-enable delete confirmation</span>
                    </MenubarItem>
                    <MenubarSeparator />
                  </>
                )}
                <MenubarItem data-testid="switch-team-button" onSelect={onSwitchTeam}>
                  <ArrowLeftRight className="size-4" />
                  <span>Switch Team</span>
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
        {presence}
      </div>

      <div
        className="absolute bottom-6 right-6 z-50 flex gap-2"
        style={{ pointerEvents: 'auto' }}
      >
        {/* Fit Map Button */}
        <Button
          onClick={handleFitMap}
          variant="outline"
          className="bg-white/95 backdrop-blur-sm shadow-lg hover:bg-white border-gray-200"
          disabled={isAnimating}
        >
          <Maximize className="w-4 h-4" />
          <span>Fit Map</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="cleanup-layout-button"
          className="bg-white/95 backdrop-blur-sm shadow-lg hover:bg-white border-gray-200"
          onClick={handleCleanupLayout}
          disabled={isAnimating}
        >
          <Sparkles className="w-4 h-4" />
          <span>{isAnimating ? 'Animating…' : 'Clean-up layout'}</span>
        </Button>
      </div>
    </>
  );
}
