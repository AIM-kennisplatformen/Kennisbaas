import { X } from 'lucide-react';

import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';

export function ManagementDrawer({ title, onClose, children }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-testid="management-drawer"
        showCloseButton={false}
        className="inset-y-0 right-0 left-auto top-0 flex h-screen w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l border-stone-300 bg-[#f3efe8] p-0 shadow-2xl duration-200 sm:w-[min(40rem,92vw)] sm:max-w-none"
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
            >
              <X className="size-5" />
            </Button>
          </DialogClose>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}