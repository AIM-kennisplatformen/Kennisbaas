import { useState, useCallback, useRef, useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';

/**
 * Custom hook to handle node position animations in React Flow
 * @param {Array} nodes - Current nodes array
 * @param {Function} setNodes - Function to update nodes
 * @param {Function} setEdges - Function to update edges
 * @param {Function} updateEdgePositions - Function to update edge positions based on node positions
 * @returns {Object} - Animation controls and state
 */
export function useFlowAnimation(nodes, setNodes, setEdges, updateEdgePositions) {
  const { fitView } = useReactFlow();
  const animationFrameRef = useRef(null);
  const [isAnimating, setIsAnimating] = useState(false);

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
    
    const duration = 1000; // Animation duration in milliseconds
    const startTime = Date.now();
    
    // Animation loop using requestAnimationFrame
    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function (ease-out cubic for smooth deceleration)
      const eased = 1 - Math.pow(1 - progress, 3);
      
      // Update all node positions at once
      setNodes((currentNodes) => {
        const updatedNodes = currentNodes.map((node, index) => {
          if (!startPositions[index] || !targetPositions[index]) return node;
          
          return {
            ...node,
            position: {
              x: startPositions[index].x + (targetPositions[index].x - startPositions[index].x) * eased,
              y: startPositions[index].y + (targetPositions[index].y - startPositions[index].y) * eased,
            },
          };
        });
        
        // Update edge positions based on new node positions
        setEdges((currentEdges) => updateEdgePositions(updatedNodes, currentEdges));
        
        return updatedNodes;
      });
      
      // Continue animation if not complete
      if (progress < 1) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        animationFrameRef.current = null;
        setIsAnimating(false);
        // Fit view to show all nodes after animation completes
        setTimeout(() => fitView({ duration: 800, padding: 0.1 }), 100);
      }
    };
    
    // Start the animation
    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, setNodes, setEdges, updateEdgePositions, fitView]);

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
    stopAnimation,
    isAnimating
  };
}