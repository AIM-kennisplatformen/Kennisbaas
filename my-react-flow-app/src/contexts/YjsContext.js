import { createContext, useContext } from 'react';

/**
 * Context for Y.js operations - allows child components to write to Y.js
 * instead of directly to Jotai atoms. This ensures all changes flow through
 * Y.js first, enabling future real-time collaboration.
 */
export const YjsContext = createContext(null);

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
