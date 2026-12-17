import { useEffect, useState } from 'react';
import { ChevronUp, Play } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

let catalog;

function useClip(id) {
  const [clip, setClip] = useState();
  useEffect(() => {
    if (!id) return;
    // The manual also runs on sites without the optional media directory.
    catalog ??= fetch('/help-media/index.json').then(response => response.ok ? response.json() : {}).catch(() => ({}));
    catalog.then(entries => setClip(entries[id]));
  }, [id]);
  return clip;
}

function duration(clip) {
  return Math.floor(clip.seconds / 60) + ':' + String(clip.seconds % 60).padStart(2, '0');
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

function Player({ path, clip, lang, start = false }) {
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <video ref={start ? undefined : revealPlayer} controls playsInline preload="none" autoPlay={start}
        poster={path + '.jpg'} src={path + '.mp4'} lang={lang}
        className="aspect-video w-full rounded-xl bg-stone-100" onError={() => setFailed(true)}>
        <track kind="captions" default={clip.draft} src={path + '.vtt'} srcLang={lang} label={lang === 'nl' ? 'Nederlands' : 'English'} />
      </video>
      {failed && <p role="status" className="mt-2">Video unavailable. Read the transcript below.</p>}
      <p className="float-right mt-2 text-xs leading-5 text-stone-600">{clip.draft ? 'Preview · captions only' : 'AI-generated voice'}</p>
      <details className="mt-2">
        <summary className="w-fit cursor-pointer font-medium">Transcript</summary>
        <p lang={lang} className="mt-2 whitespace-pre-line leading-6">{clip[lang]}</p>
      </details>
    </div>
  );
}

export function HelpVideo({ id }) {
  const clip = useClip(id);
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
          <span>{open ? 'Close video' : 'Watch video'} · {duration(clip)}</span>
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
  const clip = useClip(open && 'screen-map');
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
              <span>{nl ? 'Bekijk introductie' : 'Watch introduction'} · {duration(clip)}</span>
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
