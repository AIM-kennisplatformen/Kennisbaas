import { ConceptLink } from './ConceptLink';
import { useBasePath } from './navigation';
import { typeStyle } from './typeStyle';

function FieldValue({ value }) {
  if (Array.isArray(value)) {
    return (
      <ul className="list-disc pl-5">
        {value.map((entry, index) => (
          <li key={`${index}:${entry}`}>{String(entry)}</li>
        ))}
      </ul>
    );
  }
  return <>{String(value)}</>;
}

function Frame({ children, onClose, uuid, status }) {
  return (
    <aside
      aria-label="Concept"
      data-testid="concept-panel"
      data-concept-uuid={uuid}
      data-status={status}
      className="fixed inset-x-0 bottom-0 z-20 max-h-[75vh] overflow-y-auto rounded-t-xl border border-slate-200 bg-white p-4 shadow-2xl lg:static lg:max-h-none lg:rounded-lg lg:shadow-none"
    >
      <div className="mb-2 flex justify-end">
        <button type="button" className="rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-100" onClick={onClose}>
          Close
        </button>
      </div>
      {children}
    </aside>
  );
}

export function ConceptPanel({ uuid, focus, types, actions }) {
  const basePath = useBasePath();
  if (focus.status === 'loading' || focus.status === 'idle') {
    return (
      <Frame uuid={uuid} status="loading" onClose={actions.leaveFocus}>
        <p role="status" className="text-sm text-slate-500">
          Loading concept…
        </p>
      </Frame>
    );
  }
  if (focus.status === 'not-found') {
    return (
      <Frame uuid={uuid} status="not-found" onClose={actions.leaveFocus}>
        <p role="alert" className="text-sm text-slate-800">
          This concept is not part of the published site.
        </p>
        <a href={basePath} className="mt-2 inline-block text-sm underline" onClick={(event) => { event.preventDefault(); actions.leaveFocus(); }}>
          Back to the published homepage
        </a>
      </Frame>
    );
  }
  if (focus.status === 'error') {
    return (
      <Frame uuid={uuid} status="error" onClose={actions.leaveFocus}>
        <p role="alert" className="text-sm text-red-700">
          This concept could not be loaded right now.{' '}
          <button type="button" className="underline" onClick={() => actions.retryFocus(uuid)}>
            Try again
          </button>
        </p>
      </Frame>
    );
  }

  const { concept, relationships } = focus.data;
  const style = typeStyle(types, concept.type_name);

  function interceptWikiLink(event) {
    const conceptsPrefix = `${basePath}/concepts/`;
    const link = event.target.closest?.(`a[href^="${conceptsPrefix}"]`);
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = link.getAttribute('href').slice(conceptsPrefix.length).split(/[?#]/)[0];
    if (!target) return;
    event.preventDefault();
    try {
      actions.focusConcept(decodeURIComponent(target));
    } catch {
      actions.focusConcept(target);
    }
  }

  return (
    <Frame uuid={uuid} status="ready" onClose={actions.leaveFocus}>
      <p className="mb-1">
        <span className="inline-block rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: style.background, color: style.color }}>
          {concept.type_label ?? style.label}
        </span>
      </p>
      <h2 className="text-xl font-semibold text-slate-900" data-testid="concept-title">
        {concept.label}
      </h2>
      {concept.description && <p className="mt-2 text-sm text-slate-700">{concept.description}</p>}

      {concept.fields?.length > 0 && (
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="concept-fields">
          {concept.fields.map((field) => (
            <div key={field.name} className="contents">
              <dt className="font-medium text-slate-600">{field.label}</dt>
              <dd className="text-slate-900">
                <FieldValue value={field.value} />
              </dd>
            </div>
          ))}
        </dl>
      )}

      {concept.has_article && concept.wiki_html && (
        <article
          data-testid="concept-article"
          className="prose-article mt-4 border-t border-slate-200 pt-4 text-sm leading-relaxed text-slate-900"
          onClick={interceptWikiLink}
          // The server has already sanitized this HTML; it is the only authored string inserted raw.
          dangerouslySetInnerHTML={{ __html: concept.wiki_html }}
        />
      )}

      <section aria-labelledby="published-relationships" className="mt-4 border-t border-slate-200 pt-4">
        <h3 id="published-relationships" className="mb-2 text-sm font-semibold text-slate-700">
          Relationships ({relationships.length})
        </h3>
        {relationships.length === 0 ? (
          <p className="text-sm text-slate-500">This concept has no relationships.</p>
        ) : (
          <ul className="space-y-1" data-testid="concept-relationships">
            {relationships.map((relationship) => {
              const otherStyle = typeStyle(types, relationship.other.type_name);
              const outgoing = relationship.direction === 'outgoing';
              return (
                <li key={relationship.uuid} className="text-sm" data-direction={relationship.direction}>
                  <span className="sr-only">{outgoing ? 'Outgoing:' : 'Incoming:'}</span>
                  <span aria-hidden="true" className="mr-1 text-slate-500">
                    {outgoing ? '→' : '←'}
                  </span>
                  <em className="mr-1 text-slate-600">{relationship.label}</em>
                  <ConceptLink
                    uuid={relationship.other.uuid}
                    onOpen={actions.focusConcept}
                    data-testid={`neighbour-${relationship.other.uuid}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {relationship.other.label}
                  </ConceptLink>
                  <span className="ml-1 text-xs text-slate-500">{otherStyle.label}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Frame>
  );
}
