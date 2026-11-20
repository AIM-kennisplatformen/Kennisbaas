import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Hint } from '../Hint';
import { SHORTCUTS } from '../../help/shortcuts';

const EXIT_DURATION_MS = 300;

export function ManagementDrawer({
  title,
  tabs,
  activeTab,
  onSelectTab,
  onClose,
  children,
  width = 'compact',
}) {
  const [open, setOpen] = useState(true);
  const closeTimerRef = useRef(null);
  const tabRefs = useRef(new Map());

  const handleTabKeyDown = (event, currentTab) => {
    const currentIndex = tabs.findIndex((tab) => tab.id === currentTab);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (nextTab.id !== activeTab) {
      onSelectTab(nextTab.id);
    }
    tabRefs.current.get(nextTab.id)?.focus();
  };

  const requestClose = useCallback(() => {
    if (!open) return;
    setOpen(false);
    closeTimerRef.current = window.setTimeout(onClose, EXIT_DURATION_MS);
  }, [onClose, open]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
  }, []);

  const widthClass = {
    compact: 'sm:w-[min(40rem,92vw)]',
    medium: 'sm:w-[min(52rem,calc(100vw-2rem))]',
    wide: 'sm:w-[min(68rem,calc(100vw-2rem))]',
  }[width] ?? 'sm:w-[min(40rem,92vw)]';

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && requestClose()}>
      <DialogContent
        data-testid="management-drawer"
        data-width={width}
        showCloseButton={false}
        aria-describedby={undefined}
        className={`kb-paper inset-y-0 right-0 left-auto top-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l border-stone-300 bg-[#f3efe8] p-0 shadow-2xl transition-[width] duration-300 ease-out motion-reduce:transition-none data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right sm:max-w-none ${widthClass}`}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector('[data-testid="identity-self"]')?.focus();
        }}
      >
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-stone-300 px-5">
          <DialogTitle className="text-lg font-semibold text-stone-800">{title}</DialogTitle>
          <Hint label="Close" combo={SHORTCUTS.close} side="bottom" onEscape={requestClose}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close"
              data-testid="management-drawer-close"
              onClick={requestClose}
            >
              <X className="size-5" />
            </Button>
          </Hint>
        </header>
        <div
          role="tablist"
          aria-label="Management sections"
          className="flex shrink-0 overflow-x-auto border-b border-stone-300 px-3 py-2"
        >
          <div className="flex min-w-max gap-1">
            {tabs.map((tab) => {
              const selected = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  ref={(element) => {
                    if (element) {
                      tabRefs.current.set(tab.id, element);
                    } else {
                      tabRefs.current.delete(tab.id);
                    }
                  }}
                  type="button"
                  role="tab"
                  id={`management-tab-${tab.id}`}
                  aria-controls="management-tabpanel"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  data-testid={`management-tab-${tab.id}`}
                  onClick={() => {
                    if (!selected) onSelectTab(tab.id);
                  }}
                  onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                  className={[
                    'shrink-0 rounded-md px-3 py-2 text-sm font-medium outline-none transition-colors',
                    'focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-1',
                    selected
                      ? 'bg-stone-800 text-stone-50'
                      : 'text-stone-600 hover:bg-stone-200 hover:text-stone-900',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
        <div
          role="tabpanel"
          id="management-tabpanel"
          aria-labelledby={`management-tab-${activeTab}`}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        >
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}