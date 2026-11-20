import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { Button } from '../components/ui/button';
import { authedJson } from '../utils/apiClient';

const REFRESH_MS = 15_000;

/** "10 min", "1 h 5 min", "2 d": the span between two ISO times. */
function formatSpan(fromIso, toIso) {
  const minutes = Math.max(0, Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / 60_000));
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** One row per person: several tabs of the same person count once. */
function groupEditors(editors) {
  const byName = new Map();
  for (const editor of editors) {
    const person = byName.get(editor.name) ?? { name: editor.name, tabs: 0, connectedAt: null, lastChangeAt: null };
    person.tabs += 1;
    if (!person.connectedAt || editor.connected_at < person.connectedAt) person.connectedAt = editor.connected_at;
    if (editor.last_change_at && (!person.lastChangeAt || editor.last_change_at > person.lastChangeAt)) {
      person.lastChangeAt = editor.last_change_at;
    }
    byName.set(editor.name, person);
  }
  return [...byName.values()];
}

function summary(knowledgebases) {
  if (knowledgebases.length === 0) {
    return 'Nobody has a knowledge base open. A deploy now interrupts nobody.';
  }
  const people = new Set(knowledgebases.flatMap((kb) => kb.editors.map((editor) => editor.name))).size;
  const who = people === 1 ? '1 person has' : `${people} people have`;
  const what = knowledgebases.length === 1 ? '1 knowledge base' : `${knowledgebases.length} knowledge bases`;
  return `${who} ${what} open. A deploy now disconnects them.`;
}

/**
 * Admin overview of who has a knowledge base open in the editor (from the
 * collaboration server). A deploy restarts that server and disconnects them.
 */
export function OnlinePage() {
  const [online, setOnline] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOnline(await authedJson('/admin/online'));
      setError('');
    } catch (err) {
      // Never fall back to the previous or an empty list: unknown is not "nobody".
      setOnline(null);
      setError(err.status === 503
        ? 'It is unknown who is online: the collaboration server did not answer.'
        : `It is unknown who is online: ${err.message || 'the request failed.'}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <div className="space-y-5 p-5">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-stone-600">
          People with a knowledge base open in the editor. A deploy restarts the collaboration
          server and briefly disconnects them; edits they have not saved yet can be lost.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={load} aria-disabled={loading || undefined}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          Refresh
        </Button>
      </div>

      {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}

      {online ? (
        <>
          <p
            data-testid="online-summary"
            className={`rounded-md border px-3 py-2 text-sm font-medium ${online.knowledgebases.length
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}
          >
            {summary(online.knowledgebases)}
          </p>
          {online.knowledgebases.map((kb) => (
            <section
              key={kb.kb_slug}
              data-testid={`online-kb-${kb.kb_slug}`}
              className="rounded-md border border-stone-300 bg-white/60 p-4"
            >
              <h3 className="text-base font-semibold text-stone-800">{kb.name ?? kb.kb_slug}</h3>
              <ul className="mt-2 space-y-1">
                {groupEditors(kb.editors).map((person) => (
                  <li
                    key={person.name}
                    data-testid={`online-editor-${person.name}`}
                    className="flex flex-wrap items-baseline gap-x-2 text-sm text-stone-700"
                  >
                    <span className="font-medium text-stone-900">{person.name}</span>
                    {person.tabs > 1 ? <span className="text-xs text-stone-500">{person.tabs} tabs</span> : null}
                    <span className="text-stone-500">
                      {`Open for ${formatSpan(person.connectedAt, online.checked_at)} · `}
                      {person.lastChangeAt
                        ? `last edit ${formatSpan(person.lastChangeAt, online.checked_at)} ago`
                        : 'no edits yet'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="text-xs text-stone-500">
            {`Checked ${new Date(online.checked_at).toLocaleTimeString()}; refreshes every 15 seconds.`}
          </p>
        </>
      ) : null}
    </div>
  );
}
