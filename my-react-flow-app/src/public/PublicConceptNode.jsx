import { Handle, Position } from '@xyflow/react';

/**
 * A concept as the public site draws it (#109).
 *
 * Deliberately not CustomNode: that node carries rename, validation, presence
 * and selection behaviour that has no meaning without an account, and reusing
 * it would mean disabling those one by one. The public reader draws its own
 * node so those affordances are absent rather than switched off.
 *
 * The handles exist only so edges have anchor points; they are not connectable.
 */
export function PublicConceptNode({ data }) {
  return (
    <div
      data-testid={`public-concept-${data.conceptUuid}`}
      data-type-name={data.typeName || undefined}
      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-slate-800 shadow-sm"
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={{ opacity: 0 }} />
      <span className="text-sm font-medium">{data.label}</span>
      <Handle type="source" position={Position.Right} isConnectable={false} style={{ opacity: 0 }} />
    </div>
  );
}
