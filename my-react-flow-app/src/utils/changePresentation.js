const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const absoluteTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const weekday = new Intl.DateTimeFormat('en', { weekday: 'long' });
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

export function formatChangeTime(timestamp, now = new Date()) {
  const date = new Date(timestamp);
  const elapsed = now - date;
  if (elapsed < 0 || elapsed >= 7 * DAY) return absoluteTime.format(date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date < today) return date >= yesterday ? 'yesterday' : weekday.format(date);
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return relativeTime.format(-Math.floor(elapsed / MINUTE), 'minute');
  return relativeTime.format(-Math.floor(elapsed / HOUR), 'hour');
}

export const quoteChangeLabel = (label) => `«\u202f${label}\u202f»`;

const CARDINAL_TOLERANCE = Math.tan(20 * Math.PI / 180);

function movementDirection(changes) {
  let shared = '';
  for (const { displacement: { x, y } } of changes) {
    if (x === 0 && y === 0) continue;
    const horizontal = x < 0 ? 'left' : 'right';
    const vertical = y < 0 ? 'up' : 'down';
    const direction = Math.abs(y) <= Math.abs(x) * CARDINAL_TOLERANCE ? horizontal
      : Math.abs(x) <= Math.abs(y) * CARDINAL_TOLERANCE ? vertical : `${vertical} and ${horizontal}`;
    if (shared && shared !== direction) return ' in different directions';
    shared = direction;
  }
  return shared ? ` ${shared}` : '';
}

/** Quote the complete retained subject, never a substring of a verb or a bulk count. */
export function describeChange(entry) {
  const match = entry.summary.match(/^(Moved|Laid out|Renamed|Updated|Changed type of|Changed direction of|Created|Deleted|Edited the wiki text of) (.*)$/);
  if (!match) return entry.summary;
  const [, verb, subject] = match;
  const direction = entry.category === 'movement' ? movementDirection(entry.details.changes) : '';
  let concepts = 0;
  let arrows = 0;
  for (const target of entry.targets) {
    if (target.object_kind === 'concept') concepts += 1;
    else if (target.object_kind === 'arrow') arrows += 1;
  }
  if (concepts + arrows > 2) {
    const counts = [];
    if (concepts) counts.push(`${concepts} ${concepts === 1 ? 'concept' : 'concepts'}`);
    if (arrows) counts.push(`${arrows} ${arrows === 1 ? 'arrow' : 'arrows'}`);
    return `${verb.toLowerCase()} ${counts.join(' and ')}${direction}`;
  }
  if (entry.category === 'rename') {
    return `renamed ${entry.details.changes.map((change) => {
      const field = change.object_kind === 'arrow'
        ? `the ${change.property === 'label_backward' ? 'backward' : 'forward'} label from ` : '';
      return `${field}${quoteChangeLabel(change.before || '(empty)')} to ${quoteChangeLabel(change.after || '(empty)')}`;
    }).join(' and ')}`;
  }
  const target = entry.targets.find(({ label }) => subject === label || subject === `${label} and connected content`);
  return `${verb.toLowerCase()} ${target ? `${quoteChangeLabel(target.label)}${subject.slice(target.label.length)}` : subject}${direction}`;
}
