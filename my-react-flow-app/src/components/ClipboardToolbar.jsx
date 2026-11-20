import { ClipboardPaste, Copy, Scissors } from 'lucide-react';

import { SHORTCUTS } from '../help/shortcuts';
import { Button } from './ui/button';
import { Hint } from './Hint';

function ClipboardButton({ label, icon, enabled, onActivate, combo, detail }) {
  return (
    <Hint label={label} combo={combo} detail={detail} describes sideOffset={8}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-disabled={!enabled}
        data-testid={`clipboard-${label.toLowerCase()}-button`}
        onClick={() => { if (enabled) onActivate(); }}
        className="graph-action-button graph-action-icon"
      >
        {icon}
      </Button>
    </Hint>
  );
}

export function ClipboardToolbar({ clipboard }) {
  return (
    <div
      role="group"
      aria-label="Cut, copy and paste concepts"
      data-testid="clipboard-toolbar"
      data-action-section=""
      className="graph-action-section"
    >
      <ClipboardButton label="Cut" icon={<Scissors className="size-4" aria-hidden="true" />} enabled={clipboard.canCut} onActivate={clipboard.cut} combo={SHORTCUTS.cut} detail="Removes selected concepts, or the open concept." />
      <ClipboardButton label="Copy" icon={<Copy className="size-4" aria-hidden="true" />} enabled={clipboard.canCopy} onActivate={clipboard.copy} combo={SHORTCUTS.copy} detail="Copies selected concepts, or the open concept." />
      <ClipboardButton label="Paste" icon={<ClipboardPaste className="size-4" aria-hidden="true" />} enabled={clipboard.canPaste} onActivate={clipboard.paste} combo={SHORTCUTS.paste} detail="Pastes concepts from the graph clipboard. Use the shortcut to read the system clipboard." />
    </div>
  );
}
