import { cloneElement, isValidElement, useId } from 'react';

import { Keys } from '@/help/Keys';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * The app's tooltip: a short label, an optional muted second line, and the
 * shortcut as key chips.
 *
 * - The trigger must be focusable so keyboard users get the same text; wrap a
 *   disabled control in a focusable span.
 * - `describes`: the tooltip says something the control's name does not (a
 *   consequence, a reason). That text is also wired to the control as a
 *   permanent description (aria-describedby), so screen readers get it
 *   whether or not the tooltip is showing.
 * - `pointerOnly`: for things that are not tab stops or whose tooltip says
 *   nothing a keyboard user can act on; never opens on focus.
 * - `onEscape`: a tooltip that advertises Esc passes Escape on to its dialog
 *   (Radix gives Escape to the topmost layer). Without it, the first Esc
 *   closes only the tooltip, as WCAG 1.4.13 expects.
 */
export function Hint({
  label,
  detail = null,
  combo = null,
  describes = false,
  pointerOnly = false,
  side = 'top',
  sideOffset = 6,
  onEscape,
  open,
  onOpenChange,
  children,
}) {
  const descriptionId = useId();
  const description = describes ? [label, detail].filter(Boolean).join('. ') : '';
  const describedBy = [children?.props?.['aria-describedby'], description ? descriptionId : null]
    .filter(Boolean)
    .join(' ') || undefined;
  return (
    <>
      <Tooltip open={open} onOpenChange={onOpenChange}>
        <TooltipTrigger asChild openOnFocus={!pointerOnly}>
          {description && isValidElement(children)
            ? cloneElement(children, { 'aria-describedby': describedBy })
            : children}
        </TooltipTrigger>
        <TooltipContent
          side={side}
          sideOffset={sideOffset}
          onEscapeKeyDown={onEscape}
          className="flex max-w-72 flex-col items-start gap-0.5 text-left"
        >
          <span className="flex items-center gap-2">
            <span>{label}</span>
            {combo && <Keys combo={combo} tone="tooltip" />}
          </span>
          {detail && <span className="text-background/70">{detail}</span>}
        </TooltipContent>
      </Tooltip>
      {description && <span id={descriptionId} hidden>{description}</span>}
    </>
  );
}
