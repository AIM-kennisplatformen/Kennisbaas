import { useEffect, useRef } from 'react';

import { keyTargetKind } from '../utils/keyTargetKind';

/**
 * Context-dependent Escape (#17 AC-11, #18 AC-6). Priority, top down:
 *  - a sub-UI already handled it (wiki floating toolbar, link popover, wiki
 *    link autocomplete): they either preventDefault or stop propagation;
 *  - inside the wiki editor: close the editor panel (the wiki needs no
 *    explicit commit; every keystroke already persisted);
 *  - inside any other text field (inline rename, edge label, panel title):
 *    leave it to that field, which reverts its own edit;
 *  - inside a dialog: leave it to the dialog;
 *  - otherwise: clear the multi-selection.
 *
 * @param {object} options
 * @param {() => void} options.onEscapeInWiki closes the wiki panel
 * @param {() => void} options.onEscapeOnCanvas clears the multi-selection
 */
export function useCanvasEscapeKey({ onEscapeInWiki, onEscapeOnCanvas }) {
  const optionsRef = useRef(null);
  optionsRef.current = { onEscapeInWiki, onEscapeOnCanvas };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const kind = keyTargetKind(event);
      if (kind === 'wiki') {
        optionsRef.current.onEscapeInWiki();
        return;
      }
      if (kind === 'input' || kind === 'dialog') return;
      optionsRef.current.onEscapeOnCanvas();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
