import { useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Maximize, LayoutGrid, Zap, Globe, RefreshCw, Shuffle, Download, Sun, Moon } from 'lucide-react';

export function FloatingButtonBar({
  onFcoseLayout,
  onColaLayout,
  onAvsdfLayout,
  onRandomLayout,
  onFitMap,
  onExport,
  isAnimating = false,
  colorMode = 'dark',
  onToggleColorMode,
}) {
  const { fitView } = useReactFlow();
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);

  const handleFitMap = () => {
    if (onFitMap) onFitMap();
    fitView({ padding: 0.1, duration: 500 });
  };

  const handleLayoutSelect = (layoutFn) => {
    setLayoutMenuOpen(false);
    if (onFitMap) onFitMap();
    layoutFn();
  };

  const layoutOptions = [
    { name: 'Force-Directed', description: 'Organic cluster layout', icon: Zap, action: onFcoseLayout },
    { name: 'Constraint', description: 'Structured placement', icon: Globe, action: onColaLayout },
    { name: 'Circular', description: 'Radial arrangement', icon: RefreshCw, action: onAvsdfLayout },
    { name: 'Random', description: 'Randomize positions', icon: Shuffle, action: onRandomLayout },
  ];

  const btnClass = 'border-[#d8cfc3]/70 bg-[#f3efe8]/94 text-foreground shadow-lg backdrop-blur-sm hover:bg-[#f7f3ed] hover:border-[#c9beb0] dark:border-white/8 dark:bg-[#242320]/92 dark:hover:bg-[#2b2926] dark:hover:border-white/12';

  return (
    <div className="absolute bottom-6 right-6 z-50 flex gap-2 pointer-events-auto">
      {/* Dark/Light Mode Toggle */}
      {onToggleColorMode && (
        <Button
          onClick={onToggleColorMode}
          variant="outline"
          size="sm"
          className={btnClass}
          aria-label={`Switch to ${colorMode === 'dark' ? 'light' : 'dark'} mode`}
        >
          {colorMode === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
        </Button>
      )}

      {/* Export */}
      {onExport && (
        <Button onClick={onExport} variant="outline" size="sm" className={btnClass}>
          <Download className="w-3.5 h-3.5" />
        </Button>
      )}

      {/* Fit Map */}
      <Button onClick={handleFitMap} variant="outline" size="sm" className={btnClass} disabled={isAnimating}>
        <Maximize className="w-3.5 h-3.5" />
        <span className="text-xs">Fit</span>
      </Button>

      {/* Layout Dropdown */}
      <Popover open={layoutMenuOpen} onOpenChange={setLayoutMenuOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className={btnClass} disabled={isAnimating}>
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="text-xs">{isAnimating ? 'Animating...' : 'Layout'}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          side="top"
          className="w-52 border-[#d8cfc3]/70 bg-[#f3efe8]/96 p-1.5 backdrop-blur-xl dark:border-white/8 dark:bg-[#242320]/94"
          sideOffset={8}
        >
          <div className="flex flex-col gap-0.5">
            {layoutOptions.map((option) => {
              const Icon = option.icon;
              return (
                <button
                  key={option.name}
                  onClick={() => handleLayoutSelect(option.action)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[#e8e0d5]/85 dark:hover:bg-[#2d2a26]"
                  disabled={isAnimating}
                >
                  <Icon className="w-3.5 h-3.5 text-muted-foreground" />
                  <div className="flex flex-col">
                    <span className="text-xs font-medium text-foreground">{option.name}</span>
                    <span className="text-[10px] text-muted-foreground">{option.description}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
