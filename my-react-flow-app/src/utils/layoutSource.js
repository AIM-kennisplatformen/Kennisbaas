/**
 * The automatic initial layout of a newly seeded knowledgebase is saved and
 * shared but is no step of the user's undo history; every other layout is.
 */
export const isUndoableLayoutSource = (source) => source !== 'auto-seeded';
