/**
 * A concept as the public site draws it (#109).
 *
 * Deliberately not CustomNode: that node carries rename, validation, presence
 * and selection behaviour that has no meaning without an account, and reusing
 * it would mean disabling those one by one. The public reader draws its own
 * node so those affordances are absent rather than switched off.
 *
 * It has no connection handles: the canvas anchors edges on the card's
 * rectangle boundary, and the public reader cannot connect anything.
 */
export function PublicConceptNode({ data }) {
  return (
    <div
      data-type-name={data.typeName || undefined}
      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-slate-800 shadow-sm"
    >
      <button
        type="button"
        data-testid={`public-concept-${data.conceptUuid}`}
        className="nodrag nopan text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        onClick={() => data.onOpen(data.conceptUuid)}
      >
        {data.label}
      </button>
    </div>
  );
}
