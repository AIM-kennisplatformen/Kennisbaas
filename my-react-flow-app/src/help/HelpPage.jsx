import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { MANUAL_TABS, sectionNumbers } from './manual';
import { CURRENT_VERSION, RELEASES } from './releases';
import { plainText } from './markup';
import { ManualSection, ReleasesPane, SearchResults } from './HelpContent';
import { PlayAll } from './HelpVideo';
import { searchManual, searchSummary } from './search';
import { HELP_PDF_URL, helpHref } from './helpLinks';

const TABS = [...MANUAL_TABS, { id: 'releases', label: 'Releases' }];
const LINK_STYLE = 'rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-stone-500';

function HelpTopics({ tab, section, onNavigate }) {
  return (
    <nav aria-label="Help topics" className="space-y-5 text-sm">
      {TABS.map((item) => <div key={item.id}>
        <Link to={helpHref({ tab: item.id })} onClick={onNavigate} aria-current={tab === item.id ? 'page' : undefined}
          className={cn('inline-block py-1 text-stone-600', LINK_STYLE, tab === item.id && 'font-semibold text-stone-900')}>{item.label}</Link>
        {tab === item.id && item.sections && <ul className="mt-2 space-y-3 border-l border-[#ddd5c8] pl-4">
          {item.sections.map((entry) => <li key={entry.id}>
            <Link to={helpHref({ tab, section: entry.id })} onClick={onNavigate} aria-current={section === entry.id ? 'location' : undefined}
              className={cn('block py-1 text-stone-700', LINK_STYLE, section === entry.id && 'font-semibold')}>{entry.title}</Link>
            <ul className="mt-1 space-y-0.5 pl-3 text-stone-600">
              {entry.rows.map((row) => <li key={row.id}><Link to={helpHref({ tab, section: entry.id, row: row.id })} onClick={onNavigate} className={cn('block py-1 leading-5', LINK_STYLE)}>{plainText(row.term)}</Link></li>)}
            </ul>
          </li>)}
        </ul>}
        {tab === 'releases' && item.id === 'releases' && <ul className="mt-2 space-y-1 border-l border-[#ddd5c8] pl-4">
          {RELEASES.map((release) => <li key={release.version}><Link to={helpHref({ tab, row: `release-${release.version}` })} onClick={onNavigate} className={cn('block py-1 leading-5 text-stone-600', LINK_STYLE)}>{release.version}: {release.title}</Link></li>)}
        </ul>}
      </div>)}
    </nav>
  );
}

/** Public reading surface: no account, knowledgebase or collaboration session. */
export function HelpPage() {
  const { tab: requestedTab = 'basics', section } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [contentsOpen, setContentsOpen] = useState(false);
  const tab = TABS.find((item) => item.id === requestedTab);
  const addressQuery = new URLSearchParams(location.search).get('q') ?? '';
  // Input updates are urgent; router replacements may be deferred. Only a
  // real navigation (a link or Back/Forward) replaces the current draft.
  const [search, setSearch] = useState({ key: location.key, query: addressQuery });
  if (navigationType !== 'REPLACE' && search.key !== location.key) {
    setSearch({ key: location.key, query: addressQuery });
  }
  const query = search.query;
  const searching = query.trim() !== '';
  const results = searching ? searchManual(query) : [];
  const numbers = sectionNumbers();
  let target;
  try { target = decodeURIComponent(location.hash.slice(1)); } catch { target = location.hash.slice(1); }
  const knownSection = !section || tab?.sections?.some((item) => item.id === section);
  const targetSections = section ? tab?.sections?.filter((item) => item.id === section) : tab?.sections;
  const knownTarget = !target || target === 'help-content'
    || targetSections?.some((item) => item.id === target || item.rows.some((row) => row.id === target))
    || (tab?.id === 'releases' && RELEASES.some((release) => target === `release-${release.version}`));
  const found = Boolean(tab && knownSection && knownTarget);

  useEffect(() => {
    const previous = document.title;
    document.title = `${found ? tab.label : 'Help topic not found'} | Kennisbaas manual`;
    return () => { document.title = previous; };
  }, [found, tab]);

  useLayoutEffect(() => {
    // Typing updates the address without taking focus away from the search box.
    if (!found || document.activeElement?.matches('input[type="search"]')) return;
    const element = document.getElementById(target || section || 'help-content')
      ?? document.getElementById('help-content');
    if (element) {
      if (target || section) element.scrollIntoView({ block: 'start', behavior: 'instant' });
      else window.scrollTo({ top: 0, behavior: 'instant' });
      element.focus({ preventScroll: true });
    }
  }, [found, section, target, searching, location.pathname]);

  return (
    <div className="kb-paper min-h-dvh bg-[#f3efe8] text-stone-800 selection:bg-stone-300">
      <a href="#help-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-[#f7f3ed] focus:p-3 focus:outline-2 focus:outline-stone-500">Skip to help content</a>
      <header className="sticky top-0 z-10 border-b border-[#ddd5c8] bg-[#f7f3ed]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4 sm:px-8">
          <Link to="/help/basics" className={cn('mr-auto text-lg font-semibold leading-7', LINK_STYLE)}>How Kennisbaas works</Link>
          <PlayAll />
          <a href={HELP_PDF_URL} download="Kennisbaas-manual.pdf" className={cn('text-sm text-stone-600 underline', LINK_STYLE)}>Download complete manual (PDF)</a>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-6 sm:px-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12 lg:py-8">
        <aside className="min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-3">
          <button type="button" aria-expanded={contentsOpen} aria-controls="help-topics" onClick={() => setContentsOpen(!contentsOpen)} className="w-full rounded-md border border-[#ddd5c8] px-3 py-2 text-left text-sm font-medium text-stone-700 hover:bg-[#efe9df] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500 lg:hidden">{contentsOpen ? 'Hide contents' : 'Browse the manual'}</button>
          <div id="help-topics" className={cn('pt-4 lg:block lg:pt-0', !contentsOpen && 'hidden')}><HelpTopics tab={requestedTab} section={section} onNavigate={() => setContentsOpen(false)} /></div>
        </aside>
        <main id="help-content" tabIndex={-1} className="min-w-0 scroll-mt-32 outline-none">
          {found ? <>
            <h1 className="mb-2 text-2xl font-semibold leading-8">{tab.label}</h1>
            <p className="mb-6 text-sm leading-6 text-stone-600">Kennisbaas is a wiki and a knowledge graph in one. Manual for release {CURRENT_VERSION}.</p>
            <label className="mb-6 block max-w-md text-sm text-stone-600">
              Search the manual
              <input type="search" value={query} onChange={(event) => {
                const nextQuery = event.target.value;
                setSearch({ key: location.key, query: nextQuery });
                navigate({ pathname: location.pathname, search: nextQuery ? `?${new URLSearchParams({ q: nextQuery })}` : '', hash: location.hash }, { replace: true });
              }}
                aria-label="Search the manual" placeholder="Search all topics" className="mt-2 h-9 w-full rounded-md border border-[#d4cdc2] bg-[#f7f3ed] px-3 text-sm text-stone-800 shadow-sm outline-none placeholder:text-stone-500 focus-visible:border-[#b8ad9e] focus-visible:ring-[3px] focus-visible:ring-[rgba(107,94,84,0.18)]" />
            </label>
            <p role="status" className="sr-only">{searching ? searchSummary(query, results) : ''}</p>
            {searching ? <SearchResults query={query} results={results} /> : <div className="space-y-8">
              {tab.sections ? tab.sections.map((item) => <ManualSection key={item.id} section={item} tab={tab} number={tab.numbered ? numbers[item.id] : null} />) : <ReleasesPane target={target} />}
            </div>}
          </> : <>
            <h1 className="mb-3 text-2xl font-semibold leading-8">Help topic not found</h1>
            <p className="mb-4 max-w-prose text-sm leading-6 text-stone-700">This help address does not match a topic in the current manual. Browse the contents or return to Basics.</p>
            <Link to="/help/basics" className={cn('text-sm underline', LINK_STYLE)}>Return to the manual</Link>
          </>}
        </main>
      </div>
    </div>
  );
}
