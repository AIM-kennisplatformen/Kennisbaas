import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

// One TooltipProvider at the application root (main.jsx) sets the timing for
// every tooltip: 500 ms on hover, 300 ms skip-delay between neighbours, and at
// once on keyboard focus (Radix opens on focus without the delay and never on
// touch). A Tooltip rendered outside that provider (isolated component tests)
// brings its own with the same defaults.
const TooltipProviderPresence = React.createContext(false)

function TooltipProvider({
  delayDuration = 500,
  skipDelayDuration = 300,
  ...props
}) {
  return (
    <TooltipProviderPresence.Provider value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props} />
    </TooltipProviderPresence.Provider>
  );
}

function Tooltip({
  ...props
}) {
  const hasProvider = React.useContext(TooltipProviderPresence);
  const root = <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
  return hasProvider ? root : <TooltipProvider>{root}</TooltipProvider>;
}

// A tooltip opens on focus only when the person just moved focus with the
// keyboard (Tab, or the arrow keys in a tab strip or list). Focus that code puts
// back, for instance on the button that opened a dialog after Escape or a
// click, opens nothing: an open tooltip would swallow the next Escape. Each key
// press counts once, and only for a moment.
const NAVIGATION_KEYS = new Set(['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
const KEY_FRESH_MS = 500;
let lastKey = null;
let lastKeyAt = 0;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", (event) => {
    lastKey = event.key;
    lastKeyAt = Date.now();
  }, true);
  document.addEventListener("pointerdown", () => { lastKey = null; }, true);
}

function focusCameFromKeyboard() {
  const fresh = NAVIGATION_KEYS.has(lastKey) && Date.now() - lastKeyAt < KEY_FRESH_MS;
  lastKey = null;
  return fresh;
}

function TooltipTrigger({
  onFocus,
  openOnFocus = true,
  ...props
}) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event);
        // Radix skips opening when the event is default-prevented.
        if (!focusCameFromKeyboard() || !openOnFocus) event.preventDefault();
      }}
      {...props} />
  );
}

// z-[1450]: tooltips sit above the wiki's portaled popovers (toolbar 1100 up to
// the repair menu 1300) and, being small and transient, above the collaboration
// warning (1400) as well.
function TooltipContent({
  className,
  sideOffset = 0,
  children,
  ...props
}) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "bg-foreground text-background animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 motion-reduce:animate-none! z-[1450] w-fit origin-(--radix-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance",
          className
        )}
        {...props}>
        {children}
        <TooltipPrimitive.Arrow
          className="bg-foreground fill-foreground z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px]" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
