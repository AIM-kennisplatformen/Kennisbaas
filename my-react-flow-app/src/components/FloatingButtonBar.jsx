import { useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Maximize, LayoutGrid, Zap, Globe, RefreshCw, Shuffle, ArrowLeftRight } from 'lucide-react';

/**
 * FloatingButtonBar - A floating toolbar that sits on top of the graph area
 * Contains "Fit Map" and "Layout" buttons
 */
export function FloatingButtonBar({
  onFcoseLayout,
  onColaLayout,
  onAvsdfLayout,
  onRandomLayout,
  onFitMap,
  teamSlug,
  onSwitchTeam,
  isAnimating = false,
}) {
  const { fitView } = useReactFlow();
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);

  const handleFitMap = () => {
    // First deselect nodes and close panel via callback
    if (onFitMap) {
      onFitMap();
    }
    // Then fit the view
    fitView({ padding: 0.1, duration: 500 });
  };

  const handleLayoutSelect = (layoutFn) => {
    setLayoutMenuOpen(false);
    
    // First deselect nodes and close panel
    if (onFitMap) {
      onFitMap();
    }
    
    // Run the layout animation (fitView is now integrated into the animation)
    layoutFn();
  };

  const layoutOptions = [
    {
      name: 'fCoSE Layout',
      description: 'Force-directed with compound nodes',
      icon: Zap,
      action: onFcoseLayout,
    },
    {
      name: 'Cola Layout',
      description: 'Constraint-based layout',
      icon: Globe,
      action: onColaLayout,
    },
    {
      name: 'AVSDF Layout',
      description: 'Circular layout',
      icon: RefreshCw,
      action: onAvsdfLayout,
    },
    {
      name: 'Random Layout',
      description: 'Randomize positions',
      icon: Shuffle,
      action: onRandomLayout,
    },
  ];

  return (
    <>
      <div
        className="absolute left-6 top-6 z-50 flex gap-2"
        style={{ pointerEvents: 'auto' }}
      >
        <div
          data-testid="team-badge"
          className="inline-flex items-center rounded-md border border-slate-300 bg-white/95 px-3 py-2 text-sm font-medium text-slate-800 shadow-lg backdrop-blur-sm"
        >
          Team: {teamSlug}
        </div>
        <Button
          type="button"
          variant="outline"
          data-testid="switch-team-button"
          className="bg-white/95 backdrop-blur-sm shadow-lg hover:bg-white border-gray-200"
          onClick={onSwitchTeam}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>Switch Team</span>
        </Button>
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

        {/* Layout Dropdown */}
        <Popover open={layoutMenuOpen} onOpenChange={setLayoutMenuOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              className="bg-white/95 backdrop-blur-sm shadow-lg hover:bg-white border-gray-200"
              disabled={isAnimating}
            >
              <LayoutGrid className="w-4 h-4" />
              <span>{isAnimating ? 'Animating...' : 'Layout'}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            side="top"
            className="w-56 p-2"
            sideOffset={8}
          >
            <div className="flex flex-col gap-1">
              {layoutOptions.map((option) => {
                const Icon = option.icon;
                return (
                  <button
                    key={option.name}
                    onClick={() => handleLayoutSelect(option.action)}
                    className="flex items-center gap-3 w-full px-3 py-2 text-left rounded-md hover:bg-gray-100 transition-colors"
                    disabled={isAnimating}
                  >
                    <Icon className="w-4 h-4 text-gray-600" />
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">
                        {option.name}
                      </span>
                      <span className="text-xs text-gray-500">
                        {option.description}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </>
  );
}
