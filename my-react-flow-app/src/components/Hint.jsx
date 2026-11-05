import { Keys } from '@/help/Keys';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * The app's tooltip: a short label, an optional muted second line for a
 * consequence or a reason, and the shortcut as key chips. The trigger must be
 * focusable so keyboard users get the same text; wrap a disabled control in a
 * focusable span. `onEscape` lets a tooltip that advertises Esc pass Escape on
 * to the dialog it belongs to (Radix gives Escape to the topmost layer).
 */
export function Hint({
  label,
  detail = null,
  combo = null,
  side = 'top',
  sideOffset = 6,
  onEscape,
  open,
  onOpenChange,
  children,
}) {
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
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
  );
}
