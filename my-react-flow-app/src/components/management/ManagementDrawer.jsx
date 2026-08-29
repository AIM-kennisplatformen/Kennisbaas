import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';

const EXIT_DURATION_MS = 300;

export function ManagementDrawer({ title, onClose, children, width = 'default' }) {
  const [open, setOpen] = useState(true);
  const closeTimerRef = useRef(null);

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

  const widthClass = width === 'wide'
    ? 'sm:w-[min(68rem,calc(100vw-2rem))]'
    : 'sm:w-[min(40rem,92vw)]';

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && requestClose()}>
      <DialogContent
        data-testid="management-drawer"
        showCloseButton={false}
        className={`inset-y-0 right-0 left-auto top-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l border-stone-300 bg-[#f3efe8] p-0 shadow-2xl duration-300 data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right sm:max-w-none ${widthClass}`}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector('[data-testid="identity-self"]')?.focus();
        }}
      >
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-stone-300 px-5">
          <DialogTitle className="text-lg font-semibold text-stone-800">{title}</DialogTitle>
          <DialogClose asChild>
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
          </DialogClose>
        </header>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}