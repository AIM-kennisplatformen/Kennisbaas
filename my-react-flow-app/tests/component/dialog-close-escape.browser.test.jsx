import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

// The corner close button's tooltip takes Escape first (Radix gives it to the
// topmost layer) and hands it on to the dialog. Handing it on must go through
// the dialog's own onEscapeKeyDown, so a dialog that refuses Escape keeps
// refusing it while that tooltip shows.
function Harness({ refuseEscape }) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent onEscapeKeyDown={refuseEscape ? (event) => event.preventDefault() : undefined}>
        <DialogTitle>Harness</DialogTitle>
        <DialogDescription>A dialog with a field and the corner close button.</DialogDescription>
        <input aria-label="Field" />
      </DialogContent>
    </Dialog>
  );
}

function visibleTooltip() {
  return document.querySelector('[data-slot="tooltip-content"]:not([data-state="closed"])');
}

async function escapeWithCloseTooltipShowing(screen) {
  const field = screen.getByRole('textbox', { name: 'Field' });
  await expect.element(field).toHaveFocus();
  await userEvent.tab();
  await expect.element(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  await expect.poll(() => visibleTooltip()?.textContent ?? '').toContain('Close');
  await userEvent.keyboard('{Escape}');
}

afterEach(() => cleanup());

describe('Escape on the close button tooltip', () => {
  it('closes a dialog that accepts Escape', async () => {
    const screen = await render(<Harness refuseEscape={false} />);
    await escapeWithCloseTooltipShowing(screen);
    await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves a dialog that refuses Escape open', async () => {
    const screen = await render(<Harness refuseEscape />);
    await escapeWithCloseTooltipShowing(screen);
    await expect.poll(visibleTooltip).toBeNull();
    // A closing dialog stays in the page while it animates out; its state
    // flips at once.
    await expect.element(screen.getByRole('dialog')).toHaveAttribute('data-state', 'open');
  });
});
