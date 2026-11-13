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

/** Quote the complete retained subject, never a substring of a verb or a bulk count. */
export function describeChange(entry) {
  const match = entry.summary.match(/^(Moved|Laid out|Renamed|Updated|Changed type of|Changed direction of|Created|Deleted|Edited the wiki text of) (.+)$/);
  if (!match) return entry.summary;
  const [, verb, subject] = match;
  const target = entry.targets.find(({ label }) => subject === label || subject === `${label} and connected content`);
  return `${verb.toLowerCase()} ${target ? `${quoteChangeLabel(target.label)}${subject.slice(target.label.length)}` : subject}`;
}
