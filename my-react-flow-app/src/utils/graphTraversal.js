/**
 * Calculate the shortest distance from a selected node to all other nodes using BFS
 * @param {string} selectedNodeId - The ID of the selected node
 * @param {Array} nodes - Array of React Flow nodes
 * @param {Array} edges - Array of React Flow edges
 * @returns {Map<string, number>} Map of nodeId to distance (0 for selected, 1 for neighbors, etc.)
 */
export function calculateNodeDistances(selectedNodeId, nodes, edges) {
  // Create adjacency list for the graph
  const adjacencyList = new Map();
  
  // Initialize adjacency list for all nodes
  nodes.forEach(node => {
    adjacencyList.set(node.id, []);
  });
  
  // Build adjacency list from edges (treating graph as undirected)
  edges.forEach(edge => {
    const sourceNeighbors = adjacencyList.get(edge.source) || [];
    const targetNeighbors = adjacencyList.get(edge.target) || [];
    
    if (!sourceNeighbors.includes(edge.target)) {
      sourceNeighbors.push(edge.target);
    }
    if (!targetNeighbors.includes(edge.source)) {
      targetNeighbors.push(edge.source);
    }
    
    adjacencyList.set(edge.source, sourceNeighbors);
    adjacencyList.set(edge.target, targetNeighbors);
  });
  
  // BFS to calculate distances
  const distances = new Map();
  const queue = [[selectedNodeId, 0]]; // [nodeId, distance]
  const visited = new Set([selectedNodeId]);
  
  distances.set(selectedNodeId, 0);
  
  while (queue.length > 0) {
    const [currentNodeId, currentDistance] = queue.shift();
    
    const neighbors = adjacencyList.get(currentNodeId) || [];
    
    for (const neighborId of neighbors) {
      if (!visited.has(neighborId)) {
        visited.add(neighborId);
        const neighborDistance = currentDistance + 1;
        distances.set(neighborId, neighborDistance);
        queue.push([neighborId, neighborDistance]);
      }
    }
  }
  
  // Set infinite distance for unreachable nodes
  nodes.forEach(node => {
    if (!distances.has(node.id)) {
      distances.set(node.id, Infinity);
    }
  });
  
  return distances;
}