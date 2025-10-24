import cytoscape from 'cytoscape';
import avsdf from 'cytoscape-avsdf';
import cola from 'cytoscape-cola';

// Register the layout extensions
cytoscape.use(avsdf);
cytoscape.use(cola);

/**
 * Convert React Flow nodes and edges to Cytoscape format
 * @param {Array} nodes - React Flow nodes
 * @param {Array} edges - React Flow edges
 * @returns {Array} Cytoscape elements array
 */
function reactFlowToCytoscape(nodes, edges) {
  const cytoscapeElements = [];
  
  // Convert nodes
  nodes.forEach(node => {
    cytoscapeElements.push({
      group: 'nodes',
      data: { id: node.id },
      position: { x: node.position.x, y: node.position.y }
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
 * @param {Array} nodes - React Flow nodes
 * @param {Array} edges - React Flow edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyAvsdfLayout(nodes, edges, options = {}) {
  // Create headless cytoscape instance
  const cy = cytoscape({
    headless: true,
    elements: reactFlowToCytoscape(nodes, edges)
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
 * Update React Flow nodes with new positions from layout
 * @param {Array} nodes - Original React Flow nodes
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
 * @param {Array} nodes - React Flow nodes
 * @param {Array} edges - React Flow edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyColaLayout(nodes, edges, options = {}) {
  // Create headless cytoscape instance
  const cy = cytoscape({
    headless: true,
    elements: reactFlowToCytoscape(nodes, edges)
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