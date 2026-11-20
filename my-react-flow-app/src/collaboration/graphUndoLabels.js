import { readLatest } from '../yjs/graphHistory.js';

/** What a layout step is called; it has no objects. A layout that still animates is offered under the same name. */
export const LAYOUT_STEP_LABEL = 'layout';

/** Object labels are cut at this many characters in step labels. */
export const STEP_LABEL_OBJECT_LENGTH = 40;

const RENAME_FIELDS = new Set(['label', 'label_forward', 'label_backward']);

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

/** The label in quotes, cut after 40 user-perceived characters (a ZWJ emoji or a combining sequence is never split). */
const quote = (text) => {
  const characters = Array.from(graphemes.segment(text), ({ segment }) => segment);
  const cut = characters.length > STEP_LABEL_OBJECT_LENGTH
    ? `${characters.slice(0, STEP_LABEL_OBJECT_LENGTH).join('')}…`
    : text;
  return `“${cut}”`;
};

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const NO_SCAN = Object.freeze({ insertions: [], deletions: [] });

/** The verb follows the Changes categories; a set-field step is told apart by the fields it touched. */
function verbOf(kind, touched) {
  if (kind === 'create' || kind === 'delete' || kind === 'move' || kind === 'layout') return kind;
  const fields = new Set([...touched.values()].map(({ field }) => field));
  if (fields.has('typed')) return 'type change';
  if (fields.has('flipped_direction')) return 'direction flip';
  if ([...fields].some((field) => RENAME_FIELDS.has(field))) return 'rename';
  return 'edit';
}

/**
 * What a step did, for undo and redo tooltips and messages: a verb and its
 * objects, e.g. `rename of “Jazz”`, `move of 3 concepts`, `delete of “Miles
 * Davis” and 2 arrows`, `layout`. The labels are read now, from the live graph
 * or from what the step retains of deleted records, so that the label survives
 * deleting or renaming the object later. `step` is the command the step
 * remembers (`getGraphStep`).
 */
export function describeStep(reader, stackItem, step) {
  // A layout has no objects and a move names its targets: neither needs the structs of the step.
  if (step.kind === 'layout') return LAYOUT_STEP_LABEL;
  const scanned = step.kind === 'move' ? NO_SCAN : reader.scan(stackItem);
  const touched = reader.touchedFields(scanned);
  const verb = verbOf(step.kind, touched);
  if (verb === 'direction flip') return verb;

  const typeOf = reader.recordTypes(scanned);
  const labelOf = (root, id) => {
    const record = typeOf(root, id);
    return String((root === 'entities'
      ? readLatest(record, 'label')
      : readLatest(record, 'label_forward') || readLatest(record, 'label_backward')) ?? '');
  };
  let nodes;
  let edges;
  if (verb === 'create' || verb === 'delete') {
    const spans = verb === 'create' ? scanned.insertions : scanned.deletions;
    nodes = reader.idsOf(spans, 'entities');
    edges = reader.idsOf(spans, 'edges');
  } else if (verb === 'move') {
    nodes = step.targets.map(String);
    edges = [];
  } else {
    const records = [...touched.values()];
    nodes = [...new Set(records.filter(({ root }) => root === 'entities').map(({ id }) => String(id)))];
    edges = [...new Set(records.filter(({ root }) => root === 'edges').map(({ id }) => String(id)))];
  }

  const phrases = [];
  if (nodes.length === 1) {
    const label = labelOf('entities', nodes[0]);
    phrases.push(label === '' ? 'an unnamed concept' : quote(label));
  } else if (nodes.length > 1) phrases.push(`${nodes.length} concepts`);
  if (edges.length === 1 && nodes.length === 0) {
    const label = labelOf('edges', edges[0]);
    phrases.push(label === '' ? 'an arrow' : quote(label));
  } else if (edges.length > 0) phrases.push(plural(edges.length, 'arrow'));
  return phrases.length === 0 ? verb : `${verb} of ${phrases.join(' and ')}`;
}
