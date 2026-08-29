import { Check, LockKeyhole, Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { Button } from './ui/button';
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
  fieldRef,
  highlighted = false,
}) {
  const [open, setOpen] = useState(false);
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
    onChange(next);
  };

  return (
    <div
      ref={fieldRef}
      data-testid="subset-control"
      aria-readonly={readOnly ? 'true' : 'false'}
      tabIndex={-1}
      className={cn(
        'mt-4 rounded-lg border border-stone-300/80 bg-[#f7f3ed]/80 px-3 py-2.5',
        highlighted && 'ring-2 ring-blue-500 ring-offset-2',
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-stone-500">
            {label}
          </div>
          {readOnly && (
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-stone-500">
              <LockKeyhole size={11} aria-hidden="true" />
              Set by your team
            </div>
          )}
        </div>
        {!readOnly && choices.length > 0 && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
                <Plus size={13} aria-hidden="true" />
                Add
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-0" align="end">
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
      <div className="flex min-h-7 flex-wrap gap-1.5">
        {selectedValues.map((selected) => (
          <span
            key={selected}
            className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white/80 px-2.5 py-1 text-xs font-medium text-stone-700"
          >
            {selected}
            {!readOnly && (
              <button
                type="button"
                aria-label={`Remove ${selected}`}
                className="rounded-full text-stone-400 hover:text-rose-700"
                onClick={() => toggleValue(selected)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
        {selectedValues.length === 0 && (
          <span className="py-1 text-xs text-stone-500">
            Choose at least one {label.toLowerCase()} to finish this concept.
          </span>
        )}
      </div>
    </div>
  );
}
