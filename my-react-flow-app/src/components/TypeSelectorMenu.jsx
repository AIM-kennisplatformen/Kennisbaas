import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import { useSchemaDiscovery } from '@/hooks/useSchemaDiscovery';
import { formatTypeName } from '@/utils/labelUtils';

const UFC_TYPE_NAME = 'unidentified_flying_concept';

/** Show the filter input only when there are more concrete types than this. */
const FILTER_THRESHOLD = 4;

/**
 * TypeSelectorMenu — a popover command palette for picking a concept type.
 *
 * Props:
 * - open            {boolean}                    Whether the menu is visible.
 * - anchorPosition  {{ x: number, y: number }}   Screen-space position to anchor the popover.
 * - mode            {'creation' | 'change-type'} Determines Escape behaviour.
 * - currentTypeName {string}                     The current type_name of the target node.
 * - suggestedTypeName {string | null}              The type that is highlighted when the menu opens in creation mode, so that
 *                                                  `Enter` chooses it (the filter's one `type:` value).
 * - onSelect        {(typeName: string) => void} Called when a type is chosen.
 * - onCancel        {() => void}                 Called when the operation is cancelled (change-type mode only).
 */
export function TypeSelectorMenu({
  open,
  anchorPosition,
  mode = 'creation',
  currentTypeName,
  suggestedTypeName = null,
  onSelect,
  onCancel,
}) {
  const { schema } = useSchemaDiscovery();
  const [search, setSearch] = useState('');
  // Track whether onSelect was already called for this "open" session
  // to prevent onOpenChange from firing a duplicate/conflicting callback.
  const hasSelectedRef = useRef(false);

  // Get concept types from schema with their display metadata
  const allTypes = schema?.concept_types ?? [];

  // Separate UFC from the rest so we can render it first
  const ufcType = allTypes.find((t) => t.type_name === UFC_TYPE_NAME);
  const concreteTypes = allTypes.filter((t) => t.type_name !== UFC_TYPE_NAME);

  // Only show the "Keep it untyped" option when the node IS currently UFC
  const showUfc = Boolean(ufcType) && (mode === 'creation' || currentTypeName === UFC_TYPE_NAME);
  // Only show the filter input when there are enough types to warrant it
  const showFilter = concreteTypes.length > FILTER_THRESHOLD;

  // Reset search and selection guard when menu opens
  useEffect(() => {
    if (open) {
      setSearch('');
      hasSelectedRef.current = false;
    }
  }, [open]);

  // Handle click-away: in change-type mode this cancels; in creation mode selects UFC.
  // Skipped if a deliberate selection already triggered onSelect.
  const handleOpenChange = useCallback(
    (nextOpen) => {
      if (!nextOpen && open && !hasSelectedRef.current) {
        if (mode === 'change-type') {
          onCancel?.();
        } else {
          hasSelectedRef.current = true;
          onSelect?.(UFC_TYPE_NAME);
        }
      }
    },
    [mode, onCancel, onSelect, open],
  );

  // Handle Escape key: intercept before Radix Popover dismisses
  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (hasSelectedRef.current) return;
        hasSelectedRef.current = true;
        if (mode === 'creation') {
          onSelect?.(UFC_TYPE_NAME);
        } else {
          onCancel?.();
        }
      }
    },
    [mode, onCancel, onSelect],
  );

  // Handle type selection from the command list
  const handleSelectType = useCallback(
    (typeName) => {
      if (hasSelectedRef.current) return;
      hasSelectedRef.current = true;
      onSelect?.(typeName);
    },
    [onSelect],
  );

  if (!open) return null;

  const ufcDisplay = ufcType?.display ?? {};
  const ufcColor = ufcDisplay.color ?? '#607D8B';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {/* Virtual anchor positioned at the requested screen coordinates */}
      <PopoverAnchor asChild>
        <div
          data-testid="tsm-anchor"
          style={{
            position: 'fixed',
            left: anchorPosition?.x ?? 0,
            top: anchorPosition?.y ?? 0,
            width: 1,
            height: 1,
            pointerEvents: 'none',
          }}
        />
      </PopoverAnchor>

      <PopoverContent
        className="w-52 p-0"
        side="bottom"
        align="start"
        sideOffset={4}
        onKeyDown={handleKeyDown}
        onOpenAutoFocus={(e) => {
          // Always focus the cmdk search input so keyboard navigation
          // (arrow keys, Enter) works immediately — even when the input
          // is visually hidden (sr-only) because there are few types.
          e.preventDefault();
          setTimeout(() => {
            const input = document.querySelector(
              '[data-testid="type-selector-menu"] [data-slot="command-input"]',
            );
            input?.focus();
          }, 10);
        }}
        data-testid="type-selector-menu"
      >
        {/* The menu mounts its list when it opens, so the default value is the highlight it opens with. */}
        <Command
          defaultValue={mode === 'creation' ? suggestedTypeName ?? undefined : undefined}
          shouldFilter={true}
          className="rounded-lg border-none shadow-none"
        >
          {/* Title */}
          <p className="px-3 pt-2 pb-0.5 text-[9px] font-medium tracking-wider text-muted-foreground/70">
            Choose a type for this concept
          </p>

          {/* Filter input — always in DOM for cmdk keyboard nav,
              but visually hidden when there are few types */}
          <div className={showFilter ? '' : 'sr-only'}>
            <CommandInput
              aria-label="Filter types"
              placeholder="Filter types…"
              value={search}
              onValueChange={setSearch}
              className="text-xs h-8"
              data-testid="tsm-search-input"
            />
          </div>

          {/* One list for every item: cmdk finds the highlighted item through the last list it mounts, so a second
              list for "Keep it untyped" would leave Enter nothing to choose among the types. */}
          <CommandList className="max-h-[260px]">
            <CommandEmpty className="py-3 text-xs">No types found.</CommandEmpty>

            {/* Concrete concept types — listed first */}
            <CommandGroup>
              {concreteTypes.map((type) => {
                const display = type.display ?? {};
                const color = display.color ?? '#607D8B';

                return (
                  <CommandItem
                    key={type.type_name}
                    value={type.type_name}
                    onSelect={() => handleSelectType(type.type_name)}
                    data-testid={`tsm-type-${type.type_name}`}
                    className="flex items-center gap-2 cursor-pointer py-1"
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs truncate">
                      {formatTypeName(type.type_name)}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>

            {/* UFC — at the bottom; only shown when the node is currently UFC */}
            {showUfc && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value={UFC_TYPE_NAME}
                    onSelect={() => handleSelectType(UFC_TYPE_NAME)}
                    data-testid={`tsm-type-${UFC_TYPE_NAME}`}
                    className="flex items-center gap-2 cursor-pointer py-1.5"
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: ufcColor }}
                      aria-hidden="true"
                    />
                    <span className="flex flex-col min-w-0">
                      <span className="text-xs truncate">
                        Keep it untyped for now
                      </span>
                      <span className="text-[10px] text-muted-foreground leading-tight">
                        i.e. an unidentified flying concept
                      </span>
                    </span>
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
