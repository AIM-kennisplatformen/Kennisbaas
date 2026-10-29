import { useState, useCallback, useRef, useEffect } from 'react';
import { useGraphApi } from '../graph/GraphApiContext';
import { applyAvsdfLayout, applyColaLayout, applyFcoseLayout } from '../utils/cytoscapeLayout';
import { useYjs } from '../contexts/YjsContext';
import { createFcoseAnimation } from '../utils/fcoseAnimation';

const DEBUG_LAYOUT = import.meta.env.DEV && import.meta.env.VITE_DEBUG_GRAPH_PROJECTION === 'true';

function positiveDimension(...values) {
  for (const value of values) {
    const dimension = Number(value);
    if (Number.isFinite(dimension) && dimension > 0) return dimension;
  }
  return 1;
}

/**
 * Calculate the viewport needed to fit nodes at their target positions using
 * each node's current measured footprint.
 * @param {Array} nodes - Graph nodes carrying measured dimensions
 * @param {Array} positions - Array of target {x, y} top-left positions
 * @param {number} viewportWidth - Width of the viewport container
 * @param {number} viewportHeight - Height of the viewport container
 * @param {number} padding - Padding around the nodes (as a fraction, e.g., 0.1 = 10%)
 * @returns {Object} - { x, y, zoom } viewport settings
 */
function calculateFitViewport(nodes, positions, viewportWidth, viewportHeight, padding = 0.1) {
  if (!positions || positions.length === 0) {
    return { x: 0, y: 0, zoom: 1 };
  }

  // Calculate bounds from the same per-node dimensions supplied to layout.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  positions.forEach((position, index) => {
    if (!position) return;
    const node = nodes[index];
    const width = positiveDimension(node?.measured?.width, node?.width, node?.data?.width, 160);
    const height = positiveDimension(node?.measured?.height, node?.height, node?.data?.height, 80);
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + width);
    maxY = Math.max(maxY, position.y + height);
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
 * Custom hook to handle node position animations on the graph canvas.
 * Every frame writes local node positions and an instant viewport
 * (`setViewport(..., { duration: 0 })`); shared coordinates are written once,
 * after the final frame.
 * @param {Array} nodes - Current nodes array
 * @param {Array} edges - Current edges array
 * @param {Function} setNodes - Function to update nodes
 * @returns {Object} - Animation controls and state
 */
export function useFlowAnimation(nodes, edges, setNodes) {
  const graphRef = useRef({ nodes, edges });
  graphRef.current = { nodes, edges };
  const api = useGraphApi();
  // Call through the api object: its methods are not guaranteed to be free of
  // `this`. Per frame the promise from setViewport is not awaited, as with
  // React Flow; a duration-0 viewport is read back by the next getViewport().
  const getViewport = useCallback(() => api.getViewport(), [api]);
  const setViewport = useCallback((viewport, options) => api.setViewport(viewport, options), [api]);
  const animationFrameRef = useRef(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const fcoseAnimationRef = useRef(null);
  const [completionSequence, setCompletionSequence] = useState(0);
  
  // Get syncAllPositions from Y.js context to sync layout results to collaborators
  const { syncAllPositions, ydoc } = useYjs();
  const documentRef = useRef(ydoc);
  documentRef.current = ydoc;

  const stopAnimation = useCallback((reason = 'stopped') => {
    fcoseAnimationRef.current?.cancel(reason);
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
      setIsAnimating(false);
    }
  }, []);

  // Function to randomize node positions with smooth animation
  const randomizePositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    stopAnimation('replaced');
    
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
    const targetViewport = calculateFitViewport(nodes, targetPositions, viewportWidth, viewportHeight, 0.1);
    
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
  }, [nodes, setNodes, setViewport, getViewport, syncAllPositions, stopAnimation]);

  // Function to apply avsdf layout with smooth animation
  const applyAvsdfPositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    stopAnimation('replaced');
    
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
    const targetViewport = calculateFitViewport(nodes, targetPositions, viewportWidth, viewportHeight, 0.1);
    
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
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions, stopAnimation]);

  // Function to apply cola layout with smooth animation
  const applyColaPositions = useCallback(() => {
    if (nodes.length === 0) return;
    
    stopAnimation('replaced');
    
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
    const targetViewport = calculateFitViewport(nodes, targetPositions, viewportWidth, viewportHeight, 0.1);
    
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
  }, [nodes, edges, setNodes, setViewport, getViewport, syncAllPositions, stopAnimation]);

  // Function to apply fcose layout with smooth animation
  const applyFcosePositions = useCallback((options = {}) => {
    const previous = fcoseAnimationRef.current;
    stopAnimation('replaced');
    // A replacement calculation starts from the restored local presentation.
    if (previous) graphRef.current = { ...graphRef.current, nodes: previous.restore(graphRef.current.nodes) };
    const { nodes, edges } = graphRef.current;
    if (nodes.length === 0) return;
    const source = options.source ?? 'fcose';

    if (DEBUG_LAYOUT) {
      console.debug('[FlowAnimation] layout start', {
        ydocClientId: ydoc?.clientID ?? null,
        source,
        nodeCount: nodes.length,
        edgeCount: edges.length,
      });
    }
    
    const request = createFcoseAnimation({
      getGraph: () => graphRef.current,
      getDocument: () => documentRef.current,
      ydoc,
      setNodes,
      getViewport,
      setViewport,
      syncAllPositions,
      options: {
        ...options,
        onComplete: ({ finalPositions, source }) => {
          if (DEBUG_LAYOUT) {
            console.debug('[FlowAnimation] layout complete', {
              ydocClientId: ydoc?.clientID ?? null,
              source,
              nodeCount: finalPositions.length,
            });
          }
          options.onComplete?.({ finalPositions, source });
        },
      },
      onFinish: () => {
        if (fcoseAnimationRef.current !== request) return;
        fcoseAnimationRef.current = null;
        setIsAnimating(false);
      },
      onFinalFrame: () => setCompletionSequence((sequence) => sequence + 1),
    });
    fcoseAnimationRef.current = request;
    if (!request.check()) return;
    setIsAnimating(true);
    
    // Get target positions from fcose layout using cytoscape
    const newPositions = applyFcoseLayout(nodes, edges, {
      quality: 'proof', // Highest quality for better node placement
      randomize: options.randomize ?? true,
      nodeSeparation: 600, // Wider spacing keeps measured Demand cards apart
      idealEdgeLength: 900,
      nodeRepulsion: 50000, // Much stronger repulsion to prevent overlaps
      gravity: 0.05, // Very low gravity to allow maximum spreading
      gravityRange: 5.0, // Larger gravity range
      numIter: 5000, // Existing iteration limit; convergence can finish earlier
      initialEnergyOnIncremental: 0.3, // Lower initial energy
      tile: true, // Use tiling to prevent overlaps
      tilingPaddingVertical: 20,
      tilingPaddingHorizontal: 20
    });
    
    const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
    
    // Calculate the target viewport from the same measured node footprints.
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(nodes, targetPositions, viewportWidth, viewportHeight, 0.1);
    
    request.start(newPositions, targetViewport, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, [setNodes, setViewport, getViewport, syncAllPositions, ydoc, stopAnimation]);

  // Publish only after the exact final nodes committed, so a newer queued edit
  // cannot be overwritten or reported as a successful layout.
  useEffect(() => {
    fcoseAnimationRef.current?.afterCommit();
  }, [nodes, edges, ydoc, isAnimating, completionSequence]);

  // Cleanup animation on unmount
  useEffect(() => {
    return () => {
      fcoseAnimationRef.current?.cancel('unmounted', false);
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, []);


  return {
    randomizePositions,
    applyAvsdfPositions,
    applyColaPositions,
    applyFcosePositions,
    stopAnimation,
    isAnimating
  };
}
