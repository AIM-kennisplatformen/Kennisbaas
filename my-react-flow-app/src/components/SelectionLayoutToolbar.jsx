import { ChevronDown, LayoutGrid } from 'lucide-react';

import { GRID_COLUMN_OPTIONS } from '../utils/graphLayoutGeometry';
import { Hint } from './Hint';
import {
  Menubar,
  MenubarCheckboxItem,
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
  const { gridEnabled, changeGridEnabled, smartGuidesEnabled, changeSmartGuides, selectedCount, canArrange, arrange, onMenuOpen } = layoutTools;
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
      <Menubar
        className="h-auto border-0 bg-transparent p-0 shadow-none"
        onValueChange={(value) => { if (value) onMenuOpen?.(); }}
      >
        <MenubarMenu>
          <Hint label="Snap grid" detail="Grid and Smart Guides settings" describes sideOffset={8}>
            <MenubarTrigger
              aria-label="Snap grid"
              className="graph-action-button graph-action-icon justify-center gap-0.5"
              style={gridEnabled ? { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' } : undefined}
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="5" r="1.5" /><circle cx="12" cy="5" r="1.5" /><circle cx="19" cy="5" r="1.5" />
                <circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
                <circle cx="5" cy="19" r="1.5" /><circle cx="12" cy="19" r="1.5" /><circle cx="19" cy="19" r="1.5" />
              </svg>
              <ChevronDown className="size-4" aria-hidden="true" />
            </MenubarTrigger>
          </Hint>
          <MenubarContent side="top" align="start" alignOffset={0} sideOffset={8}>
            <MenubarGroup>
              <MenubarCheckboxItem checked={gridEnabled} onCheckedChange={changeGridEnabled}>
                Show Grid
              </MenubarCheckboxItem>
              <MenubarCheckboxItem checked={smartGuidesEnabled} onCheckedChange={changeSmartGuides}>
                Smart Guides
              </MenubarCheckboxItem>
            </MenubarGroup>
          </MenubarContent>
        </MenubarMenu>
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
              <MenubarSub>
                <MenubarSubTrigger disabled={!canArrangeSelection} className="data-[disabled]:pointer-events-none data-[disabled]:opacity-50">
                  Make columns
                </MenubarSubTrigger>
                <MenubarSubContent>
                  <MenubarGroup>
                    {GRID_COLUMN_OPTIONS.map((columns) => (
                      <MenubarItem
                        key={columns}
                        disabled={!canArrangeSelection}
                        onSelect={() => arrange({ type: 'grid', columns })}
                      >
                        {columns} {columns === 1 ? 'column' : 'columns'}
                      </MenubarItem>
                    ))}
                  </MenubarGroup>
                </MenubarSubContent>
              </MenubarSub>
              <MenubarItem disabled={!canArrangeSelection} onSelect={() => arrange({ type: 'avsdf' })}>
                Make circle
              </MenubarItem>
              <MenubarItem disabled={!canArrangeSelection} onSelect={() => arrange({ type: 'fcose' })}>
                Make network
              </MenubarItem>
            </MenubarGroup>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
    </div>
  );
}
