import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Figure } from './figures';
import { HelpVideo } from './HelpVideo';
import { Keys } from './Keys';
import { parseInline } from './markup';
import { OPEN_RELEASES, RELEASES, formatReleaseDate } from './releases';
import { searchSummary } from './search';
import { helpHref } from './helpLinks';

const ROLE_LABELS = { admin: 'Admins', owner: 'Team owners' };
const LINK_STYLE = 'rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-stone-500';

function TopicLink({ href, external, children }) {
  // The editor's modal also mounts without a router in component consumers.
  return external
    ? <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_STYLE}>{children}</a>
    : <Link to={href} className={LINK_STYLE}>{children}</Link>;
}

function Markup({ text }) {
  return parseInline(text).map((segment, index) => {
    const key = `${segment.type}-${index}`;
    if (segment.type === 'ui') return <strong key={key} className="font-semibold text-stone-800">{segment.value}</strong>;
    if (segment.type === 'keys') return <Keys key={key} combo={segment.keys} className="mx-0.5" />;
    if (segment.type === 'code') return <code key={key} className="rounded-md border border-[#e6dfd3] bg-[#fbf8f3] px-1 font-mono text-[0.8125rem] text-stone-800">{segment.value}</code>;
    return <Fragment key={key}>{segment.value}</Fragment>;
  });
}

// A drawn dot has equal space on both sides in Overpass; readers hear a comma.
function Sep() {
  return <><span className="sr-only">, </span><span aria-hidden="true" data-help-sep="" className="mx-2 inline-block size-[3px] shrink-0 rounded-full bg-stone-400 align-middle" /></>;
}

function RolePills({ roles = [] }) {
  return roles.map((role) => <span key={role} className="ml-2 inline-flex whitespace-nowrap rounded-full bg-[oklch(95%_0.052_163.051)] px-2 py-0.5 align-middle text-xs font-normal leading-4 text-[oklch(50.8%_0.118_165.612)]">{ROLE_LABELS[role]}</span>);
}

function ManualRow({ row, tab, section, divided = true, external }) {
  return (
    <div id={row.id} data-help-row={row.id} data-testid={`help-row-${row.id}`} tabIndex={-1}
      className={cn('grid gap-1 py-3 focus-visible:outline-2 focus-visible:outline-stone-500 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4', external ? 'scroll-mt-0' : 'scroll-mt-32', divided && 'border-t border-[#e6dfd3] first:border-t-0 first:pt-0')}>
      <dt className="text-sm font-semibold leading-6 text-stone-800">
        <TopicLink href={helpHref({ tab: tab.id, section: section.id, row: row.id })} external={external}><Markup text={row.term} /></TopicLink>
        <RolePills roles={row.roles} />
      </dt>
      <dd className="m-0 min-w-0 text-sm leading-6 text-stone-700">
        <Markup text={row.body} />
        {row.figure && <Figure id={row.figure} className="mt-3 block" />}
      </dd>
      <HelpVideo id={row.id} />
    </div>
  );
}

export function ManualSection({ section, number, tab, external = false }) {
  const headingId = `help-section-${section.id}`;
  return (
    <section id={section.id} data-help-section={section.id} aria-labelledby={headingId} tabIndex={-1}
      className="scroll-mt-32 border-t border-[#e6dfd3] pt-5 first:border-t-0 first:pt-0 focus-visible:outline-2 focus-visible:outline-stone-500">
      <h3 id={headingId} className="mb-3 text-base font-semibold leading-6 text-stone-800">
        <TopicLink href={helpHref({ tab: tab.id, section: section.id })} external={external}>{number ? <>{number}<Sep />{section.title}</> : section.title}</TopicLink>
        <RolePills roles={section.roles} />
      </h3>
      <dl className="m-0">{section.rows.map((row) => <ManualRow key={row.id} row={row} tab={tab} section={section} external={external} />)}</dl>
    </section>
  );
}

function ReleaseSection({ release, external }) {
  const headingId = `help-release-heading-${release.version}`;
  return (
    <section id={`release-${release.version}`} data-help-section={`release-${release.version}`} data-testid={`help-release-${release.version}`} aria-labelledby={headingId} tabIndex={-1} className="scroll-mt-32 focus-visible:outline-2 focus-visible:outline-stone-500">
      <h3 id={headingId} className="text-base font-semibold leading-6 text-stone-800">
        <TopicLink href={helpHref({ tab: 'releases', row: `release-${release.version}` })} external={external}>{release.version}<Sep />{formatReleaseDate(release.date)}<Sep />{release.title}</TopicLink>
      </h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-stone-700 marker:text-stone-400">{release.changes.map((change) => <li key={change}><Markup text={change} /></li>)}</ul>
    </section>
  );
}

export function ReleasesPane({ external = false, target }) {
  const open = RELEASES.slice(0, OPEN_RELEASES);
  const folded = RELEASES.slice(OPEN_RELEASES);
  return (
    <div className="space-y-6">
      <p className="max-w-[64ch] text-sm leading-6 text-stone-600">What changed, for people who use Kennisbaas. New controls, changed behaviour and fixed annoyances; nothing under the bonnet. The newest releases are open; older ones fold away below.</p>
      {open.map((release) => <ReleaseSection key={release.version} release={release} external={external} />)}
      {folded.length > 0 && <details key={target} open={folded.some((release) => target === `release-${release.version}`) || undefined} data-testid="help-earlier-releases" className="group border-t border-[#e6dfd3] pt-4">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium text-stone-600 outline-none hover:text-stone-900 focus-visible:ring-2 focus-visible:ring-stone-500 focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden="true" className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" />Earlier releases<Sep />{`${folded.at(-1).version} to ${folded[0].version}`}
        </summary>
        <div className="mt-5 space-y-6">{folded.map((release) => <ReleaseSection key={release.version} release={release} external={external} />)}</div>
      </details>}
    </div>
  );
}

export function SearchResults({ query, results, external = false }) {
  return (
    <div data-testid="help-search-results">
      <p aria-hidden="true" className="mb-3 text-sm leading-6 text-stone-600">{searchSummary(query, results)}</p>
      {results.map(({ tab, section, row }) => <div key={row.id} className="border-t border-[#e6dfd3] pt-3">
        <p data-testid="help-result-crumb" className="text-xs leading-4 text-stone-600">{tab.label}<Sep />{section.title}</p>
        <dl className="m-0"><ManualRow row={row} tab={tab} section={section} divided={false} external={external} /></dl>
      </div>)}
    </div>
  );
}
