import { useEffect, useRef } from 'react';

import { keyTargetKind } from '../utils/keyTargetKind';

/**
 * Keys that delete concepts and relations on the canvas, for React Flow's
 * `deleteKeyCode` and the focused-concept listener alike. The context menu
 * shows Delete as the hint on Windows and Linux, so both keys must work.
 */
export const GRAPH_DELETE_KEY_CODES = ['Backspace', 'Delete'];

/**
 * Delete/Backspace with nothing selected removes the focused concept (#18
 * AC-2). React Flow's built-in delete only takes nodes carrying `selected`,
 * so after an Escape-deselect the still-open wiki's concept would otherwise
 * have no keyboard route to deletion.
 *
 * Keys typed in text fields or pressed inside a dialog never delete.
 *
 * @param {object} options
 * @param {() => boolean} options.hasSelection true while React Flow owns the delete
 * @param {() => string|number|null} options.getFocusedConceptId the CCN, if any
 * @param {(id: string) => void} options.onDeleteFocused confirms and deletes
 */
export function useFocusedConceptDeleteKey({ hasSelection, getFocusedConceptId, onDeleteFocused }) {
  const optionsRef = useRef(null);
  optionsRef.current = { hasSelection, getFocusedConceptId, onDeleteFocused };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!GRAPH_DELETE_KEY_CODES.includes(event.key)) return;
      // No `defaultPrevented` guard: React Flow's own key watcher calls
      // preventDefault on every canvas Backspace (to stop the browser
      // navigating back), so it says nothing about whether anything was deleted.
      if (keyTargetKind(event) !== 'canvas') return;
      const current = optionsRef.current;
      if (current.hasSelection()) return;
      const id = current.getFocusedConceptId();
      if (id == null) return;
      current.onDeleteFocused(String(id));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
