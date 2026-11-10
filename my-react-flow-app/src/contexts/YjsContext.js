import { createContext, createElement, useContext, useMemo } from 'react';

/**
 * Context for Y.js operations - allows child components to write to Y.js
 * instead of directly to Jotai atoms. This ensures all changes flow through
 * Y.js first, enabling future real-time collaboration.
 */
export const YjsContext = createContext(null);

const EntityFieldMutationContext = createContext(null);
const LabelInputMutationContext = createContext(null);

// Cards need the guarded mutation operation, not awareness or save receipts.
// Keep its function identity as the context value so unrelated broadcasts do
// not invalidate every card's entity/schema/measurement hooks.
// Label lifecycle controls have their own stable, narrow subscription too.
export function YjsProvider({ value, children }) {
  const labelInputs = useMemo(() => ({
    startLabelInput: value.startLabelInput,
    commitLabelInput: value.commitLabelInput,
    cancelLabelInput: value.cancelLabelInput,
  }), [value.startLabelInput, value.commitLabelInput, value.cancelLabelInput]);
  return createElement(YjsContext.Provider, { value },
    createElement(EntityFieldMutationContext.Provider, { value: value.updateEntityField },
      createElement(LabelInputMutationContext.Provider, { value: labelInputs }, children)));
}

export function useEntityFieldMutation() {
  const update = useContext(EntityFieldMutationContext);
  if (typeof update !== 'function') {
    throw new Error('useEntityFieldMutation must be used within a YjsProvider');
  }
  return update;
}

export function useLabelInputMutations() {
  const operations = useContext(LabelInputMutationContext);
  if (!operations || typeof operations.startLabelInput !== 'function'
    || typeof operations.commitLabelInput !== 'function' || typeof operations.cancelLabelInput !== 'function') {
    throw new Error('useLabelInputMutations requires label lifecycle operations in YjsProvider');
  }
  return operations;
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
