import { Check, Plus, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { Button } from './ui/button';
import { Hint } from './Hint';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from './ui/command';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { cn } from '../lib/utils';

export function SubsetTagControl({
  fieldName,
  label,
  value,
  assignedValues,
  onChange,
  onEditStart,
  fieldRef,
  highlighted = false,
}) {
  const [open, setOpen] = useState(false);
  const editScope = useRef();
  const selectedValues = useMemo(
    () => (Array.isArray(value) ? value : value ? [value] : []),
    [value],
  );
  const choices = Array.isArray(assignedValues) ? assignedValues : [];
  const readOnly = choices.length === 1;

  if (!fieldName) return null;

  const toggleValue = (nextValue) => {
    if (readOnly) return;
    const next = selectedValues.includes(nextValue)
      ? selectedValues.filter((item) => item !== nextValue)
      : [...selectedValues, nextValue];
    onChange(next, { expectedTypedScope: open ? editScope.current : onEditStart?.() });
  };

  return (
    <div
      ref={fieldRef}
      data-testid="subset-control"
      aria-readonly={readOnly ? 'true' : 'false'}
      tabIndex={-1}
      className={cn(
        'mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1',
        highlighted && 'rounded-sm ring-2 ring-blue-500 ring-offset-2',
      )}
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-stone-400">
        {label}
      </span>
      {selectedValues.map((selected) => {
        const tag = (
          <span
            key={selected}
            // Read-only tags can be reached with Tab, so keyboard users get the
            // same explanation as people pointing at them.
            tabIndex={readOnly ? 0 : undefined}
            className="inline-flex items-center gap-1 rounded-full border border-stone-300/80 bg-white/60 px-2 py-0.5 text-xs font-medium text-stone-600 outline-none focus-visible:ring-2 focus-visible:ring-stone-400"
          >
            {selected}
            {!readOnly && (
              <Hint label={`Remove ${selected}`}>
                <button
                  type="button"
                  aria-label={`Remove ${selected}`}
                  className="rounded-full text-stone-400 hover:text-rose-700"
                  onClick={() => toggleValue(selected)}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </Hint>
            )}
          </span>
        );
        return readOnly ? (
          <Hint key={selected} label={`Your team works in one ${label.toLowerCase()}. New concepts get it once they have a type.`} describes>
            {tag}
          </Hint>
        ) : tag;
      })}
      {selectedValues.length === 0 && (
        <span className="text-xs text-stone-500">
          Choose at least one {label.toLowerCase()} to finish this concept.
        </span>
      )}
      {!readOnly && choices.length > 0 && (
        <Popover open={open} onOpenChange={(nextOpen) => {
          if (nextOpen) editScope.current = onEditStart?.();
          setOpen(nextOpen);
        }}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs text-stone-500">
              <Plus size={12} aria-hidden="true" />
              Add
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-0" align="start">
            <Command>
              <CommandInput placeholder={`Find ${label.toLowerCase()}…`} />
              <CommandList>
                <CommandEmpty>No available values.</CommandEmpty>
                {choices.map((choice) => {
                  const selected = selectedValues.includes(choice);
                  return (
                    <CommandItem
                      key={choice}
                      value={choice}
                      onSelect={() => toggleValue(choice)}
                    >
                      <Check className={cn('mr-2 h-4 w-4', selected ? 'opacity-100' : 'opacity-0')} />
                      {choice}
                    </CommandItem>
                  );
                })}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
