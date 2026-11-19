import { ChevronDown, Grid3X3, LayoutGrid } from 'lucide-react';

import { GRID_COLUMN_OPTIONS, LAYOUT_ALGORITHMS } from '../utils/graphLayoutGeometry';
import { Button } from './ui/button';
import { Hint } from './Hint';
import {
  Menubar,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from './ui/menubar';

export function SelectionLayoutToolbar({ layoutTools }) {
  const { gridEnabled, toggleGrid, selectedCount, canArrange, arrange, onMenuOpen } = layoutTools;
  const canSnap = canArrange && selectedCount >= 1;
  const canArrangeSelection = canArrange && selectedCount >= 2;
  const selectionHint = !canArrange
    ? 'Editing is temporarily unavailable'
    : selectedCount === 0
      ? 'Select concepts to arrange them'
      : selectedCount === 1
        ? 'Snap this concept to the grid, or select more concepts to arrange them'
        : 'Arrange only the selected concepts';

  return (
    <div
      role="group"
      aria-label="Grid and selection layout"
      data-action-section=""
      className="graph-action-section"
    >
      <Hint label="Snap grid" detail="Show a 12-unit grid and snap movement to it" describes sideOffset={8}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Snap grid"
          aria-pressed={gridEnabled}
          onClick={toggleGrid}
          className="graph-action-button graph-action-icon"
          style={gridEnabled ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' } : undefined}
        >
          <Grid3X3 data-icon="inline-start" aria-hidden="true" />
        </Button>
      </Hint>
      <Menubar
        className="h-auto border-0 bg-transparent p-0 shadow-none"
        onValueChange={(value) => { if (value) onMenuOpen?.(); }}
      >
        <MenubarMenu>
          <Hint label="Selection layout" detail={selectionHint} describes sideOffset={8}>
            <MenubarTrigger aria-label="Selection layout" className="graph-action-button gap-2">
              <LayoutGrid className="size-4" aria-hidden="true" />
              <span>Layout</span>
              <ChevronDown className="size-4" aria-hidden="true" />
            </MenubarTrigger>
          </Hint>
          <MenubarContent side="top" align="end" alignOffset={0} sideOffset={8}>
            <MenubarGroup>
              <MenubarItem disabled={!canSnap} onSelect={() => arrange({ type: 'snap' })}>
                Snap to grid
              </MenubarItem>
            </MenubarGroup>
            <MenubarSeparator />
            <MenubarGroup>
              <MenubarItem disabled={!canArrangeSelection} onSelect={() => arrange({ type: 'row' })}>
                Make row
              </MenubarItem>
              <MenubarItem disabled={!canArrangeSelection} onSelect={() => arrange({ type: 'column' })}>
                Make column
              </MenubarItem>
              <MenubarSub>
                <MenubarSubTrigger disabled={!canArrangeSelection} className="data-[disabled]:pointer-events-none data-[disabled]:opacity-50">
                  Make grid
                </MenubarSubTrigger>
                <MenubarSubContent>
                  <MenubarGroup>
                    {GRID_COLUMN_OPTIONS.map((columns) => (
                      <MenubarItem
                        key={columns}
                        disabled={!canArrangeSelection}
                        onSelect={() => arrange({ type: 'grid', columns })}
                      >
                        {columns} columns
                      </MenubarItem>
                    ))}
                  </MenubarGroup>
                </MenubarSubContent>
              </MenubarSub>
            </MenubarGroup>
            <MenubarSeparator />
            <MenubarSub>
              <MenubarSubTrigger disabled={!canArrangeSelection} className="data-[disabled]:pointer-events-none data-[disabled]:opacity-50">
                Apply layout
              </MenubarSubTrigger>
              <MenubarSubContent>
                <MenubarGroup>
                  {LAYOUT_ALGORITHMS.map((algorithm) => (
                    <MenubarItem
                      key={algorithm.id}
                      disabled={!canArrangeSelection}
                      onSelect={() => arrange({ type: algorithm.id })}
                    >
                      {algorithm.label}
                    </MenubarItem>
                  ))}
                </MenubarGroup>
              </MenubarSubContent>
            </MenubarSub>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
    </div>
  );
}
