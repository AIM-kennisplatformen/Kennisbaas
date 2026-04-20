import { useState, useCallback, useRef, useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';
import { applyAvsdfLayout, applyColaLayout, applyFcoseLayout } from '../utils/cytoscapeLayout';
import { applyDagreLayout } from '../utils/dagreLayout';
import { useYjs } from '../contexts/YjsContext';

/**
 * Calculate the viewport needed to fit all nodes with given positions
 * @param {Array} positions - Array of {x, y} positions
 * @param {number} viewportWidth - Width of the viewport container
 * @param {number} viewportHeight - Height of the viewport container
 * @param {number} padding - Padding around the nodes (as a fraction, e.g., 0.1 = 10%)
 * @param {number} nodeWidth - Width of each node
 * @param {number} nodeHeight - Height of each node
 * @returns {Object} - { x, y, zoom } viewport settings
 */
function calculateFitViewport(positions, viewportWidth, viewportHeight, padding = 0.1, nodeWidth = 160, nodeHeight = 80) {
  if (!positions || positions.length === 0) {
    return { x: 0, y: 0, zoom: 1 };
  }

  // Calculate bounding box of all node positions
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  positions.forEach(pos => {
    if (pos) {
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + nodeWidth);
      maxY = Math.max(maxY, pos.y + nodeHeight);
    }
  });

  // Add padding
  const paddingX = (maxX - minX) * padding;
  const paddingY = (maxY - minY) * padding;
  minX -= paddingX;
  minY -= paddingY;
  maxX += paddingX;
  maxY += paddingY;

  const contentWidth = maxX - minX;
  const contentHeight = maxY - minY;

  // Calculate zoom to fit
  const zoomX = viewportWidth / contentWidth;
  const zoomY = viewportHeight / contentHeight;
  const zoom = Math.min(zoomX, zoomY, 1); // Don't zoom in beyond 1

  // Calculate viewport position to center the content
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const x = viewportWidth / 2 - centerX * zoom;
  const y = viewportHeight / 2 - centerY * zoom;

  return { x, y, zoom };
}

/**
 * Custom hook to handle node position animations in React Flow
 * @param {Array} nodes - Current nodes array
 * @param {Array} edges - Current edges array
 * @param {Function} setNodes - Function to update nodes
 * @returns {Object} - Animation controls and state
 */
export function useFlowAnimation(nodes, edges, setNodes) {
  const { setViewport, getViewport } = useReactFlow();
  const animationFrameRef = useRef(null);
  const [isAnimating, setIsAnimating] = useState(false);
  
  // Get syncAllPositions from Y.js context to sync layout results to collaborators
  const { syncAllPositions, ydoc } = useYjs();

  // Function to randomize node positions with smooth animation
  const randomizePositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    // Cancel any ongoing animation
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    
    setIsAnimating(true);
    
    // Store start positions and generate random target positions
    const startPositions = nodes.map(node => ({ ...node.position }));
    const targetPositions = nodes.map(() => ({
      x: Math.random() * 1500,
      y: Math.random() * 1500,
    }));
    
    // Store initial viewport and calculate target viewport for fitView
    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(targetPositions, viewportWidth, viewportHeight, 0.1);
    
    const duration = 1000; // Animation duration in milliseconds
    const startTime = Date.now();
    
    // Animation loop using requestAnimationFrame
    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function (ease-out cubic for smooth deceleration)
      const eased = 1 - Math.pow(1 - progress, 3);
      
      // Check if remaining movement is negligible (sub-pixel)
      let maxRemainingMovement = 0;
      for (let i = 0; i < startPositions.length; i++) {
        if (startPositions[i] && targetPositions[i]) {
          const remainingX = Math.abs((targetPositions[i].x - startPositions[i].x) * (1 - eased));
          const remainingY = Math.abs((targetPositions[i].y - startPositions[i].y) * (1 - eased));
          maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
        }
      }
      
      // If all nodes have essentially stopped moving (< 0.5 pixels), end animation early
      const isEffectivelyComplete = maxRemainingMovement < 0.5;
      
      // Update all node positions at once
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node, index) => {
          if (!startPositions[index] || !targetPositions[index]) return node;
          
          return {
            ...node,
            position: {
              x: isEffectivelyComplete ? targetPositions[index].x : startPositions[index].x + (targetPositions[index].x - startPositions[index].x) * eased,
              y: isEffectivelyComplete ? targetPositions[index].y : startPositions[index].y + (targetPositions[index].y - startPositions[index].y) * eased,
            },
          };
        });
        
        return updatedNodes;
      });
      
      // Animate viewport to fit all nodes
      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased
      }, { duration: 0 });
      
      // Continue animation if not complete and still has visible movement
      if (progress < 1 && !isEffectivelyComplete) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        // Sync final positions to Y.js for collaborative sync
        const finalPositions = nodes.map((node, index) => ({
          id: node.id,
          position: targetPositions[index]
        }));
        syncAllPositions(finalPositions);
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, setNodes, setViewport, getViewport, syncAllPositions]);

  // Function to apply avsdf layout with smooth animation
  const applyAvsdfPositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    // Cancel any ongoing animation
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    
    setIsAnimating(true);
    
    // Store start positions
    const startPositions = nodes.map(node => ({ ...node.position }));
    
    // Get target positions from avsdf layout using cytoscape
    const newPositions = applyAvsdfLayout(nodes, edges, { nodeSeparation: 120 });
    
    // Convert to array format matching nodes order
    const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
    
    // Store initial viewport and calculate target viewport for fitView
    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(targetPositions, viewportWidth, viewportHeight, 0.1);
    
    const duration = 1000; // Animation duration in milliseconds
    const startTime = Date.now();
    
    // Animation loop using requestAnimationFrame
    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function (ease-out cubic for smooth deceleration)
      const eased = 1 - Math.pow(1 - progress, 3);
      
      // Check if remaining movement is negligible (sub-pixel)
      let maxRemainingMovement = 0;
      for (let i = 0; i < startPositions.length; i++) {
        if (startPositions[i] && targetPositions[i]) {
          const remainingX = Math.abs((targetPositions[i].x - startPositions[i].x) * (1 - eased));
          const remainingY = Math.abs((targetPositions[i].y - startPositions[i].y) * (1 - eased));
          maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
        }
      }
      
      // If all nodes have essentially stopped moving (< 0.5 pixels), end animation early
      const isEffectivelyComplete = maxRemainingMovement < 0.5;
      
      // Update all node positions at once
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node, index) => {
          if (!startPositions[index] || !targetPositions[index]) return node;
          
          return {
            ...node,
            position: {
              x: isEffectivelyComplete ? targetPositions[index].x : startPositions[index].x + (targetPositions[index].x - startPositions[index].x) * eased,
              y: isEffectivelyComplete ? targetPositions[index].y : startPositions[index].y + (targetPositions[index].y - startPositions[index].y) * eased,
            },
          };
        });
        
        return updatedNodes;
      });
      
      // Animate viewport to fit all nodes
      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased
      }, { duration: 0 });
      
      // Continue animation if not complete and still has visible movement
      if (progress < 1 && !isEffectivelyComplete) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        // Sync final positions to Y.js for collaborative sync
        const finalPositions = nodes.map((node, index) => ({
          id: node.id,
          position: targetPositions[index]
        }));
        syncAllPositions(finalPositions);
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions]);

  // Function to apply cola layout with smooth animation
  const applyColaPositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    // Cancel any ongoing animation
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    
    setIsAnimating(true);
    
    // Store start positions
    const startPositions = nodes.map(node => ({ ...node.position }));
    
    // Get target positions from cola layout using cytoscape
    // Cola will run all iterations synchronously because animate is false
    const newPositions = applyColaLayout(nodes, edges, {
      edgeLength: 150,
      nodeSpacing: 90,
      maxSimulationTime: 4000
    });
    
    // Convert to array format matching nodes order
    const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
    
    // Store initial viewport and calculate target viewport for fitView
    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(targetPositions, viewportWidth, viewportHeight, 0.1);
    
    const duration = 1000; // Animation duration in milliseconds
    const startTime = Date.now();
    
    // Animation loop using requestAnimationFrame
    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function (ease-out cubic for smooth deceleration)
      const eased = 1 - Math.pow(1 - progress, 3);
      
      // Check if remaining movement is negligible (sub-pixel)
      let maxRemainingMovement = 0;
      for (let i = 0; i < startPositions.length; i++) {
        if (startPositions[i] && targetPositions[i]) {
          const remainingX = Math.abs((targetPositions[i].x - startPositions[i].x) * (1 - eased));
          const remainingY = Math.abs((targetPositions[i].y - startPositions[i].y) * (1 - eased));
          maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
        }
      }
      
      // If all nodes have essentially stopped moving (< 0.5 pixels), end animation early
      const isEffectivelyComplete = maxRemainingMovement < 0.5;
      
      // Update all node positions at once
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node, index) => {
          if (!startPositions[index] || !targetPositions[index]) return node;
          
          return {
            ...node,
            position: {
              x: isEffectivelyComplete ? targetPositions[index].x : startPositions[index].x + (targetPositions[index].x - startPositions[index].x) * eased,
              y: isEffectivelyComplete ? targetPositions[index].y : startPositions[index].y + (targetPositions[index].y - startPositions[index].y) * eased,
            },
          };
        });
        
        return updatedNodes;
      });
      
      // Animate viewport to fit all nodes
      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased
      }, { duration: 0 });
      
      // Continue animation if not complete and still has visible movement
      if (progress < 1 && !isEffectivelyComplete) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        // Sync final positions to Y.js for collaborative sync
        const finalPositions = nodes.map((node, index) => ({
          id: node.id,
          position: targetPositions[index]
        }));
        syncAllPositions(finalPositions);
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions]);

  // Function to apply fcose layout with smooth animation
  const applyFcosePositions = useCallback((options = {}) => {
    const inputNodes = Array.isArray(options.nodes) ? options.nodes : nodes;
    const inputEdges = Array.isArray(options.edges) ? options.edges : edges;
    if (inputNodes.length === 0) return;
    const source = options.source ?? 'fcose';

    console.log('[FlowAnimation] applyFcosePositions start', {
      ydocClientId: ydoc?.clientID ?? null,
      source,
      nodeCount: inputNodes.length,
      edgeCount: inputEdges.length,
      nodes: inputNodes.map((node) => ({
        id: String(node.id),
        position: {
          x: Number(node.position?.x ?? 0),
          y: Number(node.position?.y ?? 0),
        },
      })),
    });
    
    // Cancel any ongoing animation
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    
    setIsAnimating(true);
    
    // Store start positions
    const startPositionById = new Map(
      inputNodes.map((node) => [String(node.id), { ...node.position }]),
    );
    
    // Get target positions from fcose layout using cytoscape
    const newPositions = applyFcoseLayout(inputNodes, inputEdges, {
      quality: 'proof', // Highest quality for better node placement
      randomize: options.randomize ?? true,
      nodeSeparation: 200, // Minimum separation between nodes
      idealEdgeLength: 300, // Longer ideal edge length
      nodeRepulsion: 50000, // Much stronger repulsion to prevent overlaps
      gravity: 0.05, // Very low gravity to allow maximum spreading
      gravityRange: 5.0, // Larger gravity range
      numIter: 5000, // Many more iterations for convergence
      initialEnergyOnIncremental: 0.3, // Lower initial energy
      tile: true, // Use tiling to prevent overlaps
      tilingPaddingVertical: 20,
      tilingPaddingHorizontal: 20
    });
    
    // Convert to array format matching nodes order
    const targetPositionById = new Map(
      inputNodes.map((node) => [
        String(node.id),
        newPositions[node.id] || node.position,
      ]),
    );
    
    // Store initial viewport and calculate target viewport for fitView
    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(
      inputNodes.map((node) => targetPositionById.get(String(node.id)) || node.position),
      viewportWidth,
      viewportHeight,
      0.1,
    );
    
    const duration = 1000; // Animation duration in milliseconds
    const startTime = Date.now();
    
    // Animation loop using requestAnimationFrame
    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function (ease-out cubic for smooth deceleration)
      const eased = 1 - Math.pow(1 - progress, 3);
      
      // Check if remaining movement is negligible (sub-pixel)
      let maxRemainingMovement = 0;
      for (const node of inputNodes) {
        const id = String(node.id);
        const startPos = startPositionById.get(id);
        const targetPos = targetPositionById.get(id);
        if (startPos && targetPos) {
          const remainingX = Math.abs((targetPos.x - startPos.x) * (1 - eased));
          const remainingY = Math.abs((targetPos.y - startPos.y) * (1 - eased));
          maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
        }
      }
      
      // If all nodes have essentially stopped moving (< 0.5 pixels), end animation early
      const isEffectivelyComplete = maxRemainingMovement < 0.5;
      
      // Update the laid-out node positions (by id)
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node) => {
          const id = String(node.id);
          const startPos = startPositionById.get(id);
          const targetPos = targetPositionById.get(id);
          if (!startPos || !targetPos) return node;

          return {
            ...node,
            position: {
              x: isEffectivelyComplete ? targetPos.x : startPos.x + (targetPos.x - startPos.x) * eased,
              y: isEffectivelyComplete ? targetPos.y : startPos.y + (targetPos.y - startPos.y) * eased,
            },
          };
        });
        
        return updatedNodes;
      });
      
      // Animate viewport to fit all nodes
      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased
      }, { duration: 0 });
      
      // Continue animation if not complete and still has visible movement
      if (progress < 1 && !isEffectivelyComplete) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        // Sync final positions to Y.js for collaborative sync
        const finalPositions = inputNodes.map((node) => ({
          id: node.id,
          position: targetPositionById.get(String(node.id)) || node.position,
        }));
        console.log('[FlowAnimation] applyFcosePositions complete', {
          ydocClientId: ydoc?.clientID ?? null,
          source,
          nodeCount: finalPositions.length,
          finalPositions: finalPositions.map(({ id, position }) => ({
            id: String(id),
            position: {
              x: Number(position?.x ?? 0),
              y: Number(position?.y ?? 0),
            },
          })),
        });
        syncAllPositions(finalPositions);
        if (typeof options.onComplete === 'function') {
          options.onComplete({
            finalPositions,
            source,
          });
        }
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions, ydoc]);

  // Function to apply dagre top-down layout with smooth animation (DEMAND schema)
  const applyDagrePositions = useCallback((options = {}) => {
    const inputNodes = Array.isArray(options.nodes) ? options.nodes : nodes;
    const inputEdges = Array.isArray(options.edges) ? options.edges : edges;
    if (inputNodes.length === 0) return;
    const source = options.source ?? 'dagre';

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    setIsAnimating(true);

    const startPositionById = new Map(
      inputNodes.map((node) => [String(node.id), { ...node.position }]),
    );
    const newPositions = applyDagreLayout(inputNodes, inputEdges, options.layout || {});
    const targetPositionById = new Map(
      inputNodes.map((node) => [
        String(node.id),
        newPositions[node.id] || node.position,
      ]),
    );

    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(
      inputNodes.map((node) => targetPositionById.get(String(node.id)) || node.position),
      viewportWidth,
      viewportHeight,
      0.1,
    );

    const duration = 1000;
    const startTime = Date.now();

    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);

      let maxRemainingMovement = 0;
      for (const node of inputNodes) {
        const id = String(node.id);
        const startPos = startPositionById.get(id);
        const targetPos = targetPositionById.get(id);
        if (startPos && targetPos) {
          const remainingX = Math.abs((targetPos.x - startPos.x) * (1 - eased));
          const remainingY = Math.abs((targetPos.y - startPos.y) * (1 - eased));
          maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
        }
      }

      const isEffectivelyComplete = maxRemainingMovement < 0.5;

      setNodes((currentNodes) => currentNodes.map((node) => {
        const id = String(node.id);
        const startPos = startPositionById.get(id);
        const targetPos = targetPositionById.get(id);
        if (!startPos || !targetPos) return node;
        return {
          ...node,
          position: {
            x: isEffectivelyComplete ? targetPos.x : startPos.x + (targetPos.x - startPos.x) * eased,
            y: isEffectivelyComplete ? targetPos.y : startPos.y + (targetPos.y - startPos.y) * eased,
          },
        };
      }));

      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased,
      }, { duration: 0 });

      if (progress < 1 && !isEffectivelyComplete) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        const finalPositions = inputNodes.map((node) => ({
          id: node.id,
          position: targetPositionById.get(String(node.id)) || node.position,
        }));
        syncAllPositions(finalPositions);
        if (typeof options.onComplete === 'function') {
          options.onComplete({ finalPositions, source });
        }
      }
    };

    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions]);

  // Cleanup animation on unmount
  useEffect(() => {
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);

  // Function to stop any ongoing animation
  const stopAnimation = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
      setIsAnimating(false);
    }
  }, []);

  return {
    randomizePositions,
    applyAvsdfPositions,
    applyColaPositions,
    applyFcosePositions,
    applyDagrePositions,
    stopAnimation,
    isAnimating
  };
}
