import { BaseEdge, ExtensionCategory, register } from '@antv/g6';
import { DEFAULT_CURVATURE, getBezierEdgePoints } from './edgeGeometry';
import { FLOW_BEZIER_EDGE } from './flowBezierEdgeType';

/**
 * G6 edge type that draws React Flow's default bezier edge
 * (plans/g6-port-contract.md §2, `edgeGeometry.js`).
 *
 * The path is computed from the live card rectangles every time G6 redraws the
 * edge. G6's built-in `update-related-edges` transform redraws an edge whenever
 * one of its nodes moves or is resized, so the curve follows drags and
 * measurements without the adapter rewriting edge data each frame (static
 * `controlPoints` on G6's `cubic` would go stale on every move).
 *
 * Style keys: `sourceSide` / `targetSide` ('top' | 'right' | 'bottom' | 'left')
 * and `curvature` (React Flow's 0.25). Labels, arrows (as path markers, so they
 * follow the end tangent), halo and hit-testing come from `BaseEdge`.
 */
export { FLOW_BEZIER_EDGE };

function rectOf(node) {
  const { min, max } = node.getShape('key').getBounds();
  return { x: min[0], y: min[1], width: max[0] - min[0], height: max[1] - min[1] };
}

class FlowBezierEdge extends BaseEdge {
  getKeyPath(attributes) {
    const { sourceSide = 'bottom', targetSide = 'top', curvature = DEFAULT_CURVATURE } = attributes;
    const { sourcePoint, sourceControl, targetControl, targetPoint } = getBezierEdgePoints({
      source: rectOf(this.sourceNode),
      sourceSide,
      target: rectOf(this.targetNode),
      targetSide,
      curvature,
    });
    return [
      ['M', sourcePoint.x, sourcePoint.y],
      ['C', sourceControl.x, sourceControl.y, targetControl.x, targetControl.y, targetPoint.x, targetPoint.y],
    ];
  }
}

let registered = false;

/** Idempotent: registers the edge type with G6 once per page. */
export function registerFlowBezierEdge() {
  if (registered) return;
  register(ExtensionCategory.EDGE, FLOW_BEZIER_EDGE, FlowBezierEdge);
  registered = true;
}
