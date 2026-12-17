import { useEffect, useState } from 'react';
import { ChevronUp, Play } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { manualRows } from './manual';

let catalog;

function useCatalog(enabled = true) {
  const [clips, setClips] = useState({});
  useEffect(() => {
    if (!enabled) return;
    // The manual also runs on sites without the optional media directory.
    catalog ??= fetch('/help-media/index.json')
      .then(response => response.ok ? response.json() : {})
      .then(data => Object.fromEntries(Object.entries(data).filter(([, clip]) =>
        Number.isInteger(clip?.seconds) && clip.seconds > 0 &&
        [clip.version, clip.nl, clip.en].every(value => typeof value === 'string' && value.trim()))))
      .catch(() => ({}));
    catalog.then(setClips);
  }, [enabled]);
  return clips;
}

function duration(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function Languages({ lang, onChange }) {
  return (
    <div role="group" aria-label="Video language" className="flex rounded-full bg-[#f3ede3] p-0.5">
      {['nl', 'en'].map(code => <button type="button" key={code} lang={code} aria-pressed={lang === code}
        onClick={() => onChange(code)}
        className="rounded-full px-3 py-1 aria-pressed:bg-white aria-pressed:font-medium aria-pressed:shadow-sm">
        {code === 'nl' ? 'Nederlands' : 'English'}
      </button>)}
    </div>
  );
}

function revealPlayer(element) {
  element?.scrollIntoView({ block: 'nearest' });
}

function pauseOtherVideos(event) {
  for (const video of document.querySelectorAll('video[data-help-video]')) {
    if (video !== event.currentTarget && !video.paused) video.pause();
  }
}

function Player({ path, clip, lang, start = false, onEnded }) {
  const [failedPath, setFailedPath] = useState();
  return (
    <div>
      <video data-help-video="" ref={start ? undefined : revealPlayer} controls playsInline preload="none"
        autoPlay={start} onPlay={pauseOtherVideos} onEnded={onEnded}
        poster={path + '.jpg'} src={path + '.mp4'} lang={lang}
        className="aspect-video w-full rounded-xl bg-stone-100" onLoadedData={() => setFailedPath(null)} onError={() => setFailedPath(path)}>
        <track kind="captions" default={clip.draft} src={path + '.vtt'} srcLang={lang} label={lang === 'nl' ? 'Nederlands' : 'English'} />
      </video>
      {failedPath === path && <p role="status" className="mt-2">Video unavailable. Read the transcript below.</p>}
      <p className="float-right mt-2 text-xs leading-5 text-stone-600">{clip.draft ? 'Preview · captions only' : 'AI-generated voice'}</p>
      <details className="mt-2">
        <summary className="w-fit cursor-pointer font-medium">Transcript</summary>
        <p lang={lang} className="mt-2 whitespace-pre-line leading-6">{clip[lang]}</p>
      </details>
    </div>
  );
}

const topics = manualRows().map(({ row }) => row.id);

export function PlayAll() {
  const clips = useCatalog();
  const [lang, setLang] = useState('nl');
  const [index, setIndex] = useState(0);
  const ids = topics.filter(id => clips[id] && !clips[id].draft);
  if (ids.length < 2) return null;
  const id = ids[index];
  const total = ids.reduce((sum, key) => sum + clips[key].seconds, 0);
  return (
    <Dialog onOpenChange={open => { if (open) setIndex(0); }}>
      <DialogTrigger className="inline-flex shrink-0 items-center gap-2 rounded-full bg-stone-800 px-3.5 py-2 text-sm font-medium text-white hover:bg-stone-700 print:hidden">
        <Play aria-hidden="true" className="size-3.5 fill-current" />
        <span>Play all · {duration(total)}</span>
      </DialogTrigger>
      <DialogContent className="kb-paper max-h-[92dvh] gap-3 overflow-y-auto rounded-2xl p-4 text-sm sm:max-w-3xl sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
          <DialogTitle aria-live="polite">Video {index + 1} / {ids.length}</DialogTitle>
          <Languages lang={lang} onChange={setLang} />
        </div>
        <DialogDescription className="sr-only">Videos play in manual order. Choose a topic to jump to it.</DialogDescription>
        <select aria-label="Video topic" value={id} onChange={event => setIndex(event.target.selectedIndex)}
          className="w-full min-w-0 rounded-lg border border-stone-300 bg-white px-3 py-2 font-medium">
          {ids.map(key => <option key={key} value={key} lang={lang}>{clips[key][lang].split('\n')[0]} · {duration(clips[key].seconds)}</option>)}
        </select>
        <Player clip={clips[id]} lang={lang} path={`/help-media/${id}/${clips[id].version}/${lang}`} start
          onEnded={() => { if (index + 1 < ids.length) setIndex(index + 1); }} />
      </DialogContent>
    </Dialog>
  );
}

export function HelpVideo({ id }) {
  const clip = useCatalog()[id];
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState('nl');
  if (!clip) return null;
  const Icon = open ? ChevronUp : Play;
  return (
    <dd className="m-0 min-w-0 space-y-3 text-sm text-stone-700 sm:col-span-2 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="inline-flex items-center gap-2 rounded-full border border-[#ded5c5] bg-[#fbf8f3] px-3 py-1.5 font-medium hover:bg-[#f3ede3]">
          <Icon aria-hidden="true" className="size-3.5" />
          <span>{open ? 'Close video' : 'Watch video'} · {duration(clip.seconds)}</span>
        </button>
        {open && <Languages lang={lang} onChange={setLang} />}
      </div>
      {open && <Player key={lang} clip={clip} lang={lang} path={`/help-media/${id}/${clip.version}/${lang}`} />}
    </dd>
  );
}

export function WelcomeVideo({ accountId, skip }) {
  const key = 'kb:welcome:' + accountId;
  const [open, setOpen] = useState(() => {
    try {
      return accountId && !skip && !localStorage.getItem(key);
    } catch {
      return false;
    }
  });
  const clip = useCatalog(open)['screen-map'];
  const [lang, setLang] = useState('nl');
  const [started, setStarted] = useState(false);
  if (!open || !clip || clip.draft) return null;
  const nl = lang === 'nl';
  const path = `/help-media/screen-map/${clip.version}/${lang}`;
  function dismiss() {
    setOpen(false);
    try { localStorage.setItem(key, '1'); } catch { /* Storage can be unavailable. */ }
  }
  return (
    <Dialog open onOpenChange={dismiss}>
      <DialogContent lang={lang} className="kb-paper max-h-[92dvh] gap-4 overflow-y-auto rounded-2xl border-[#ded5c5] bg-[#fbf8f3] p-4 text-sm text-stone-800 shadow-xl sm:max-w-2xl sm:p-6">
        <header className="pr-7">
          <DialogTitle className="text-2xl font-semibold tracking-tight">{nl ? 'Welkom bij Kennisbaas' : 'Welcome to Kennisbaas'}</DialogTitle>
          <DialogDescription className="mt-1 text-stone-600">
            {nl ? 'Ontdek hoe je kaarten verbindt en samen aan de wiki werkt.' : 'See how to connect cards and work together on the wiki.'}
          </DialogDescription>
        </header>
        {started ? <Player key={lang} path={path} clip={clip} lang={lang} start /> : (
          <button type="button" onClick={() => setStarted(true)}
            className="group relative grid aspect-video w-full place-items-center overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
            <img src={path + '.jpg'} alt="" className="absolute inset-0 size-full object-cover" />
            <span className="relative inline-flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg group-hover:bg-slate-700 sm:py-2.5 sm:text-sm">
              <Play aria-hidden="true" className="size-4 fill-current" />
              <span>{nl ? 'Bekijk introductie' : 'Watch introduction'} · {duration(clip.seconds)}</span>
            </span>
          </button>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-2">
          <Languages lang={lang} onChange={code => { if (code !== lang) setStarted(false); setLang(code); }} />
          <DialogClose className="rounded-full px-2 py-2 font-medium hover:bg-stone-200">
            {started ? (nl ? 'Naar de editor' : 'Open editor') : (nl ? 'Later bekijken' : 'Watch later')}
          </DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
