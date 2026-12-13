import { ConceptLink } from './ConceptLink';
import { GROUP_PAGE_SIZE } from './api';
import { groupMembers } from './scene';
import { typeStyle } from './typeStyle';

function GroupBody({ group, overview, members, state, groupLabels, selectedUuid, types, actions }) {
  const { small } = overview;
  const loaded = small ? members.concepts.length : state?.concepts.length ?? 0;
  const total = small ? members.concepts.length : state?.total ?? group.count;
  const concepts = small ? members.concepts : state?.concepts ?? [];

  return (
    <div id={`group-body-${group.key}`} data-testid={`group-body-${group.key}`} className="pb-3 pl-2">
      {!small && state?.status === 'loading' && concepts.length === 0 && (
        <p role="status" className="py-1 text-sm text-slate-500">
          Loading concepts…
        </p>
      )}
      {!small && state?.status === 'error' && (
        <p role="alert" className="py-1 text-sm text-red-700">
          Could not load this group.{' '}
          <button type="button" className="underline" onClick={() => actions.retryGroup(group.key)}>
            Try again
          </button>
        </p>
      )}
      {concepts.length > 0 && (
        <ul className="space-y-0.5">
          {concepts.map((concept) => {
            const style = typeStyle(types, concept.type_name);
            return (
              <li key={concept.uuid}>
                <ConceptLink
                  uuid={concept.uuid}
                  onOpen={actions.focusConcept}
                  aria-current={concept.uuid === selectedUuid ? 'true' : undefined}
                  className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 aria-[current=true]:bg-slate-200"
                >
                  <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: style.color }} />
                  <span className="truncate">{concept.label}</span>
                  <span className="ml-auto shrink-0 text-xs text-slate-500">{style.label}</span>
                </ConceptLink>
              </li>
            );
          })}
        </ul>
      )}
      {!small && state?.status !== 'error' && loaded < total && (
        <div className="mt-2 flex items-center gap-3 px-2">
          <button
            type="button"
            disabled={state?.status === 'loading'}
            className="rounded border border-slate-300 bg-white px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60"
            onClick={() => actions.showMore(group.key, loaded)}
          >
            Show more
          </button>
          <span className="text-xs text-slate-500" data-testid={`group-progress-${group.key}`}>
            {loaded} of {total} shown (next {Math.min(GROUP_PAGE_SIZE, total - loaded)})
          </span>
        </div>
      )}
      {!small && state?.status === 'ready' && loaded >= total && total > 0 && (
        <p className="px-2 pt-1 text-xs text-slate-500" data-testid={`group-progress-${group.key}`}>
          All {total} shown
        </p>
      )}
      {state?.outsideLinks?.length > 0 && (
        <p className="mt-2 px-2 text-xs text-slate-600" data-testid={`group-outside-${group.key}`}>
          Also connected to:{' '}
          {state.outsideLinks
            .map((link) => `${groupLabels.get(link.group) ?? link.group} (${link.count})`)
            .join(', ')}
        </p>
      )}
    </div>
  );
}

/** The accessible view of the same grouping the graph draws: expandable groups of real links. */
export function GroupList({ overview, openGroups, groupStates, selectedUuid, actions }) {
  const groups = overview.grouping.groups;
  const groupLabels = new Map(groups.map((group) => [group.key, group.label]));
  const heading = overview.grouping.mode === 'subset' ? 'Subsets' : 'Concept types';

  return (
    <nav aria-label={heading}>
      <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{heading}</h2>
      <ul>
        {groups.map((group) => {
          const open = openGroups.includes(group.key);
          const members = groupMembers({ overview, group, openGroups, groupStates });
          return (
            <li key={group.key} className="border-b border-slate-200 last:border-0">
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`group-body-${group.key}`}
                  data-testid={`group-${group.key}`}
                  className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm font-medium hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  onClick={() => (open ? actions.closeGroup(group.key) : actions.openGroup(group.key))}
                >
                  <span aria-hidden="true" className="w-3 text-slate-500">
                    {open ? '▾' : '▸'}
                  </span>
                  <span className="truncate">{group.label}</span>
                  <span className="ml-auto rounded-full bg-slate-200 px-2 text-xs text-slate-700" data-testid={`group-count-${group.key}`}>
                    {group.count}
                  </span>
                </button>
              </h3>
              {open && (
                <GroupBody
                  group={group}
                  overview={overview}
                  members={members}
                  state={groupStates[group.key]}
                  groupLabels={groupLabels}
                  selectedUuid={selectedUuid}
                  types={overview.types}
                  actions={actions}
                />
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
