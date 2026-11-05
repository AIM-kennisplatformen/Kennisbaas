import { useCallback, useEffect, useRef, useState } from 'react';
import { useInRouterContext, useSearchParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Hint } from '@/components/Hint';
import { cn } from '@/lib/utils';
import { HelpManual } from './HelpManual';
import { HELP_TAB_IDS } from './manual';
import { CURRENT_VERSION } from './releases';
import { isReleaseUnseen, readSeenRelease, writeSeenRelease } from './seenRelease';
import { shouldOpenHelp } from './helpShortcut';
import { SHORTCUTS } from './shortcuts';

// `?help=<tab>` opens the manual on that tab once, then leaves the address.
// The manual never writes to the address, so it never adds a Back step.
function HelpDeepLink({ onOpen }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('help');
  useEffect(() => {
    if (requested === null) return;
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('help');
      return next;
    }, { replace: true });
    if (HELP_TAB_IDS.includes(requested)) onOpen(requested);
  }, [requested, onOpen, setSearchParams]);
  return null;
}

/**
 * The "?" in the editor's bottom-right corner. It owns the manual, the `?` key
 * and the new-release dot, so mounting it is all the editor has to do.
 */
export function HelpButton({ className }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('basics');
  const [seen, setSeen] = useState(readSeenRelease);
  const buttonRef = useRef(null);
  // Where focus goes when the manual closes: an element, or null for "leave
  // it on the page" (the ? key pressed with nothing focused).
  const returnFocusRef = useRef(null);
  const openRef = useRef(false);
  const tabRef = useRef(tab);
  const inRouter = useInRouterContext();
  const unseen = isReleaseUnseen(seen);

  const showTab = useCallback((nextTab) => {
    tabRef.current = nextTab;
    setTab(nextTab);
    if (nextTab === 'releases') {
      const stored = writeSeenRelease(CURRENT_VERSION);
      setSeen((current) => (current === null || stored === null ? null : CURRENT_VERSION));
    }
  }, []);

  const openManual = useCallback((nextTab = null, returnFocusTo = buttonRef.current) => {
    returnFocusRef.current = returnFocusTo;
    openRef.current = true;
    setOpen(true);
    showTab(nextTab ?? tabRef.current);
  }, [showTab]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!shouldOpenHelp(event, { manualOpen: openRef.current })) return;
      event.preventDefault();
      const active = document.activeElement;
      openManual(null, active instanceof HTMLElement && active !== document.body ? active : null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openManual]);

  const label = unseen ? `Help and manual, new release ${CURRENT_VERSION}` : 'Help and manual';

  return (
    <>
      {inRouter && <HelpDeepLink onOpen={openManual} />}
      <Hint
        label="Help and manual"
        combo={SHORTCUTS.help}
        detail={unseen ? `New: release ${CURRENT_VERSION}` : null}
        sideOffset={8}
      >
        <Button
          ref={buttonRef}
          type="button"
          variant="outline"
          size="icon"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-keyshortcuts="?"
          data-testid="help-button"
          onClick={() => openManual(null, buttonRef.current)}
          className={cn(
            'relative border-gray-200 bg-white/95 text-stone-600 shadow-lg backdrop-blur-sm hover:bg-white hover:text-stone-900',
            className,
          )}
        >
          <span aria-hidden="true" className="text-[15px] font-semibold leading-none">?</span>
          {unseen && (
            <span
              data-testid="help-new-release-dot"
              aria-hidden="true"
              className="pointer-events-none absolute -right-1 -top-1 size-[7px] rounded-full bg-[oklch(55.5%_0.163_48.998)] ring-2 ring-white"
            />
          )}
        </Button>
      </Hint>
      <HelpManual
        open={open}
        onOpenChange={(nextOpen) => {
          openRef.current = nextOpen;
          setOpen(nextOpen);
        }}
        tab={tab}
        onTabChange={showTab}
        unseenRelease={unseen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = returnFocusRef.current;
          returnFocusRef.current = null;
          // Code-returned focus opens no tooltip (see ui/tooltip.jsx).
          if (target?.isConnected) target.focus();
        }}
      />
    </>
  );
}
