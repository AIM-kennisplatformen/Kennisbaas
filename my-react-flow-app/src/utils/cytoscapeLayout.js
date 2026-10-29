import cytoscape from 'cytoscape';
import avsdf from 'cytoscape-avsdf';
import cola from 'cytoscape-cola';
import fcose from 'cytoscape-fcose';

// Register the layout extensions
cytoscape.use(avsdf);
cytoscape.use(cola);
cytoscape.use(fcose);

const FCOSE_NODE_CLEARANCE = 48;

/**
 * Convert graph nodes and edges to Cytoscape format
 * @param {Array} nodes - Graph nodes (top-left `position`, optional `measured`)
 * @param {Array} edges - Graph edges
 * @returns {Array} Cytoscape elements array
 */
function toCytoscapeElements(nodes, edges, includeNodeSize = false) {
  const cytoscapeElements = [];
  
  // Convert nodes
  nodes.forEach(node => {
    const nodeData = { id: node.id };
    
    // Add node dimensions if requested (for layouts that support it like fcose)
    if (includeNodeSize) {
      // Feed fcose the node's REAL rendered footprint so its overlap-removal /
      // tiling step leaves enough room and nodes don't end up overlapping.
      //
      // The node host reports the card's rendered size as a `dimensions`
      // change, stored on `node.measured.{width,height}`. Previously this
      // passed a hardcoded 160×80, but the custom node renders at roughly
      // ~200×120 (max-w-[220px] with multi-line content), so fcose packed
      // nodes far too tightly and produced heavily-overlapping clusters.
      // Prefer the measured size, then any explicit node/data size, then a
      // realistic default (deliberately larger than the 160×80 used for
      // bounds before measurement).
      const firstFinite = (...vals) => {
        for (const v of vals) {
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) return n;
        }
        return undefined;
      };
      const width = firstFinite(node.measured?.width, node.width, node.data?.width) ?? 200;
      const height = firstFinite(node.measured?.height, node.height, node.data?.height) ?? 120;

      nodeData.width = width;
      nodeData.height = height;
      nodeData.layoutWidth = width + FCOSE_NODE_CLEARANCE;
      nodeData.layoutHeight = height + FCOSE_NODE_CLEARANCE;
    }
    
    const position = includeNodeSize
      ? {
          // Graph nodes are positioned by their top-left corner; Cytoscape
          // positions them by their centre.
          x: node.position.x + nodeData.width / 2,
          y: node.position.y + nodeData.height / 2,
        }
      : { x: node.position.x, y: node.position.y };

    cytoscapeElements.push({
      group: 'nodes',
      data: nodeData,
      position,
    });
  });
  
  // Convert edges
  edges.forEach(edge => {
    cytoscapeElements.push({
      group: 'edges',
      data: {
        id: edge.id,
        source: edge.source,
        target: edge.target
      }
    });
  });
  
  return cytoscapeElements;
}

/**
 * Apply avsdf layout using cytoscape.js in headless mode
 * @param {Array} nodes - Graph nodes
 * @param {Array} edges - Graph edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyAvsdfLayout(nodes, edges, options = {}) {
  // Create headless cytoscape instance
  const cy = cytoscape({
    headless: true,
    elements: toCytoscapeElements(nodes, edges)
  });
  
  // Run avsdf layout with options
  const layout = cy.layout({
    name: 'avsdf',
    // Default options for avsdf
    nodeSeparation: options.nodeSeparation || 60,
    // Disable animations since we handle them in React
    animate: false,
    ...options
  });
  
  // Run the layout synchronously
  layout.run();
  
  // Extract new positions
  const newPositions = {};
  cy.nodes().forEach(node => {
    const pos = node.position();
    newPositions[node.id()] = {
      x: pos.x,
      y: pos.y
    };
  });
  
  return newPositions;
}

/**
 * Update graph nodes with new positions from layout
 * @param {Array} nodes - Original graph nodes
 * @param {Object} newPositions - Map of node IDs to positions
 * @returns {Array} Updated nodes array
 */
export function updateNodePositions(nodes, newPositions) {
  return nodes.map(node => ({
    ...node,
    position: newPositions[node.id] || node.position
  }));
}

/**
 * Apply cola layout using cytoscape.js in headless mode
 * Cola is a continuous/iterative layout that runs all iterations synchronously when animate is false
 * @param {Array} nodes - Graph nodes
 * @param {Array} edges - Graph edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyColaLayout(nodes, edges, options = {}) {
  // Create headless cytoscape instance
  const cy = cytoscape({
    headless: true,
    elements: toCytoscapeElements(nodes, edges)
  });
  
  // Run cola layout with options
  const layout = cy.layout({
    name: 'cola',
    // Disable animations - this makes cola run all iterations synchronously
    animate: false,
    // Default options for cola
    maxSimulationTime: options.maxSimulationTime || 4000, // Max time for layout
    ungrabifyWhileSimulating: false,
    fit: true,
    // Edge length and node spacing
    edgeLength: options.edgeLength || 100,
    nodeSpacing: options.nodeSpacing || 50,
    // Convergence parameters
    convergenceThreshold: options.convergenceThreshold || 0.01,
    ...options
  });
  
  // Run the layout synchronously - all iterations complete before returning
  layout.run();
  
  // Extract new positions
  const newPositions = {};
  cy.nodes().forEach(node => {
    const pos = node.position();
    newPositions[node.id()] = {
      x: pos.x,
      y: pos.y
    };
  });
  
  return newPositions;
}

/**
 * Apply fcose layout using cytoscape.js in headless mode
 * fCoSE (fast Compound Spring Embedder) is a fast, high-quality layout algorithm
 * @param {Array} nodes - Graph nodes
 * @param {Array} edges - Graph edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyFcoseLayout(nodes, edges, options = {}) {
  // Headless Cytoscape disables styles by default, which makes every node's
  // layout dimensions 1×1. Enable styles and map the measured card sizes
  // stored in data onto Cytoscape's actual node geometry so fCoSE can keep the
  // rendered cards apart.
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    style: [
      {
        selector: 'node',
        style: {
          // Inflate the collision rectangle by 24 flow units on each side.
          // The rendered card keeps its real size; the extra footprint is only
          // for layout clearance.
          width: 'data(layoutWidth)',
          height: 'data(layoutHeight)',
          padding: 0,
          'border-width': 0,
        },
      },
    ],
    elements: toCytoscapeElements(nodes, edges, true) // Include node sizes
  });
  
  // Run fcose layout with options
  const layout = cy.layout({
    name: 'fcose',
    // Disable animations - layout runs synchronously
    animate: false,
    // Default options for fcose
    quality: options.quality || 'default', // 'draft', 'default', or 'proof'
    randomize: options.randomize !== undefined ? options.randomize : true,
    nodeSeparation: options.nodeSeparation || 75,
    idealEdgeLength: options.idealEdgeLength || 150,
    edgeElasticity: options.edgeElasticity || 0.45,
    nestingFactor: options.nestingFactor || 0.1,
    gravity: options.gravity || 0.25,
    numIter: options.numIter || 2500,
    // Respect the per-node width/height supplied by toCytoscapeElements so the
    // layout's overlap-removal / tiling step keeps nodes clear of one another.
    nodeDimensionsIncludeLabels: false,
    uniformNodeDimensions: false,
    packComponents: true, // Pack connected components
    ...options
  });
  
  // Run the layout synchronously
  layout.run();
  
  // Extract new positions
  const newPositions = {};
  cy.nodes().forEach(node => {
    const pos = node.position();
    newPositions[node.id()] = {
      // Convert Cytoscape's centre position back to the graph's top-left
      // position using the same dimensions supplied to the layout.
      x: pos.x - node.data('width') / 2,
      y: pos.y - node.data('height') / 2,
    };
  });
  
  return newPositions;
}