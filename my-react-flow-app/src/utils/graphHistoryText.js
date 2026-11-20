import { MAX_GRAPH_RECORDS } from '../yjs/graphCapacity';
import { IS_MAC, formatShortcutFor } from './platform';

const PAST = Object.freeze({ undo: 'Undid', redo: 'Redid' });
const NOT_DONE = Object.freeze({ undo: 'Not undone', redo: 'Not redone' });

const plural = (count, singular, pluralForm) => (count === 1 ? singular : pluralForm);

// The single quoted object of a step label (`rename of “Jazz”`, `create of “Jazz” and 1 arrow`).
const SINGLE_OBJECT = /^[^“]+ of (“.*?”)(?: and \d+ arrows?)?$/;
const subjectOf = (label) => SINGLE_OBJECT.exec(label ?? '')?.[1] ?? null;

/**
 * Tooltip of an undo or redo button: `Undo rename of “Jazz”`, or why there is
 * nothing to do. `label` is the step label; null means the stack is empty.
 */
export function historyTooltip(direction, label, editable = true) {
  if (label === null || label === undefined) return `Nothing to ${direction}`;
  const verb = direction === 'undo' ? 'Undo' : 'Redo';
  return editable ? `${verb} ${label}` : `${verb} is unavailable while editing is paused`;
}

/** Tooltip of the Clean-up layout button while it is unavailable, worded like the undo tooltip. */
export const LAYOUT_UNAVAILABLE_TOOLTIP = 'Layout is unavailable while editing is paused';

/** Shown when Clean-up layout is refused because another client's layout holds the shared layout claim; never names that client. */
export const LAYOUT_BUSY_MESSAGE = 'Another layout is running. Try again in a moment.';

/** The keyboard shortcut of the platform: ⌘Z and ⌘⇧Z on a Mac, Ctrl+Z and Ctrl+Y elsewhere. */
export function historyShortcutLabel(direction, isMac = IS_MAC) {
  if (direction === 'undo') return formatShortcutFor(isMac, 'Z');
  return isMac ? formatShortcutFor(true, '⇧', 'Z') : formatShortcutFor(false, 'Y');
}

function describePartial(direction, { label, skipped, deadEdges }) {
  const parts = [];
  if (skipped.length > 0) {
    parts.push(`${skipped.length} ${plural(skipped.length, 'change kept because it was', 'changes kept because they were')} edited later`);
  }
  if (deadEdges > 0) {
    parts.push(`${deadEdges} ${plural(deadEdges, 'arrow', 'arrows')} not restored because a connected concept no longer exists`);
  }
  return `${PAST[direction]} ${label}; ${parts.join('; ')}.`;
}

function describeRefusal(direction, { label, reason }) {
  const prefix = `${NOT_DONE[direction]}:`;
  switch (reason) {
    case 'capacity':
      return `${prefix} the graph is at its ${MAX_GRAPH_RECORDS.toLocaleString('en-US')}-item limit.`;
    case 'connected':
      return `${prefix} another arrow now connects to ${subjectOf(label) ?? 'a concept of this step'}.`;
    case 'unavailable':
      return `${prefix} changes cannot be saved right now. Try again in a moment.`;
    default:
      return `${prefix} the graph cannot be edited right now.`;
  }
}

/**
 * The message for the result of `graphUndo.undo()` / `redo()` (`createGraphUndo`),
 * or null when nothing needs saying (the step was fully undone, or there was
 * none). Neutral on purpose: it says that a later edit exists, never whose.
 */
export function describeHistoryResult(direction, result) {
  switch (result.status) {
    case 'partial':
      return describePartial(direction, result);
    case 'blocked':
      return `${NOT_DONE[direction]}: ${subjectOf(result.label) ?? `the ${result.label}`} was changed by a later edit.`;
    case 'refused':
      return describeRefusal(direction, result);
    default:
      return null;
  }
}
