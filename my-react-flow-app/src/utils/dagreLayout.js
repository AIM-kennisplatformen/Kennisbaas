import dagre from 'dagre';

/**
 * Top-down hierarchical layout for the DEMAND schema.
 *
 * In the TQL source a `p-s-link` puts a problem visually above a solution, and
 * `s-p-link` puts a solution above a problem. Both are rendered "top to bottom"
 * in the plan, so we treat every ProblemSolutionArrow as a directed tree edge
 * from source -> target and let Dagre pick the rank.
 *
 * PeerArrow (p-p or s-s) is a sibling link with no hierarchical meaning; to
 * avoid introducing false vertical ordering we give these edges a very small
 * layout weight and a tiny min-length so they barely influence rank
 * assignment.
 */
const DEFAULT_OPTIONS = {
  rankdir: 'TB',
  nodeWidth: 200,
  nodeHeight: 90,
  ranksep: 140,
  nodesep: 40,
  edgesep: 10,
  marginx: 40,
  marginy: 40,
};

const PROBLEM_SOLUTION_ARROW_TYPE = 'problem_solution_arrow';

function getEdgeTypeName(edge) {
  return (
    edge?.data?.type_name
    || edge?.data?.arrowTypeName
    || edge?.type_name
    || null
  );
}

/**
 * Apply a dagre hierarchical layout to the given React Flow nodes/edges.
 *
 * @param {Array} nodes React Flow nodes
 * @param {Array} edges React Flow edges
 * @param {Object} [options]
 * @returns {Object} Map of node IDs to new {x, y} positions
 */
export function applyDagreLayout(nodes, edges, options = {}) {
  const settings = { ...DEFAULT_OPTIONS, ...options };

  const g = new dagre.graphlib.Graph({ multigraph: true, compound: false });
  g.setGraph({
    rankdir: settings.rankdir,
    ranksep: settings.ranksep,
    nodesep: settings.nodesep,
    edgesep: settings.edgesep,
    marginx: settings.marginx,
    marginy: settings.marginy,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const node of nodes) {
    const width = node.data?.width || settings.nodeWidth;
    const height = node.data?.height || settings.nodeHeight;
    g.setNode(String(node.id), { width, height });
  }

  const nodeIdSet = new Set(nodes.map((n) => String(n.id)));

  let edgeCounter = 0;
  for (const edge of edges) {
    const source = String(edge.source);
    const target = String(edge.target);
    if (!nodeIdSet.has(source) || !nodeIdSet.has(target)) continue;
    if (source === target) continue;

    const typeName = getEdgeTypeName(edge);
    const isHierarchical = typeName === PROBLEM_SOLUTION_ARROW_TYPE;

    g.setEdge(
      source,
      target,
      isHierarchical
        ? { weight: 4, minlen: 1 }
        : { weight: 0, minlen: 0 },
      `e${edgeCounter++}`,
    );
  }

  dagre.layout(g);

  const positions = {};
  for (const node of nodes) {
    const id = String(node.id);
    const laid = g.node(id);
    if (!laid) continue;
    const width = node.data?.width || settings.nodeWidth;
    const height = node.data?.height || settings.nodeHeight;
    positions[node.id] = {
      x: laid.x - width / 2,
      y: laid.y - height / 2,
    };
  }

  return positions;
}
