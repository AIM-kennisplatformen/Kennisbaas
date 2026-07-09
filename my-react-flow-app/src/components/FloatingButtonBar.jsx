import { Button } from './ui/button';
import {
  CMD_VIEW_FIT_MAP,
  CMD_NAV_DESELECT_ALL,
  CMD_NAV_CLOSE_DETAIL_PANEL,
} from '../commands';
import { Maximize, Sparkles } from 'lucide-react';

/**
 * FloatingButtonBar - A floating toolbar that sits on top of the graph area.
 * Hosts the top-right identity panel and the bottom-right layout buttons.
 */
export function FloatingButtonBar({
  onFcoseLayout,
  dispatch,
  identityPanel = null,
  isAnimating = false,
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
        {identityPanel}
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
