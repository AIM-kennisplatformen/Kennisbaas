import { createContext, createElement, useContext } from 'react';

/**
 * Context for Y.js operations - allows child components to write to Y.js
 * instead of directly to Jotai atoms. This ensures all changes flow through
 * Y.js first, enabling future real-time collaboration.
 */
export const YjsContext = createContext(null);

const EntityFieldMutationContext = createContext(null);

// Cards need the guarded mutation operation, not awareness or save receipts.
// Keep its function identity as the context value so unrelated broadcasts do
// not invalidate every card's entity/schema/measurement hooks.
// Structural type operations and typed-scope session handles stay in YjsContext;
// cards editing common labels subscribe only to the field operation below.
export function YjsProvider({ value, children }) {
  return createElement(YjsContext.Provider, { value },
    createElement(EntityFieldMutationContext.Provider, { value: value.updateEntityField }, children));
}

export function useEntityFieldMutation() {
  const update = useContext(EntityFieldMutationContext);
  if (typeof update !== 'function') {
    throw new Error('useEntityFieldMutation must be used within a YjsProvider');
  }
  return update;
}

/**
 * Hook to access Y.js operations from child components.
 * @returns {Object} Y.js operation functions
 */
export function useYjs() {
  const context = useContext(YjsContext);
  if (!context) {
    throw new Error('useYjs must be used within a YjsProvider');
  }
  return context;
}
