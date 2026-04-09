import { useState, useCallback, useRef, useEffect } from 'react';
import { useReactFlow } from '@xyflow/react';
import { applyAvsdfLayout, applyColaLayout, applyFcoseLayout } from '../utils/cytoscapeLayout';

function calculateFitViewport(positions, viewportWidth, viewportHeight, padding = 0.1, nodeWidth = 160, nodeHeight = 80) {
  if (!positions || positions.length === 0) {
    return { x: 0, y: 0, zoom: 1 };
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  positions.forEach(pos => {
    if (pos) {
      minX = Math.min(minX, pos.x);
      minY = Math.min(minY, pos.y);
      maxX = Math.max(maxX, pos.x + nodeWidth);
      maxY = Math.max(maxY, pos.y + nodeHeight);
    }
  });

  const paddingX = (maxX - minX) * padding;
  const paddingY = (maxY - minY) * padding;
  minX -= paddingX;
  minY -= paddingY;
  maxX += paddingX;
  maxY += paddingY;

  const contentWidth = maxX - minX;
  const contentHeight = maxY - minY;

  const zoomX = viewportWidth / contentWidth;
  const zoomY = viewportHeight / contentHeight;
  const zoom = Math.min(zoomX, zoomY, 1);

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const x = viewportWidth / 2 - centerX * zoom;
  const y = viewportHeight / 2 - centerY * zoom;

  return { x, y, zoom };
}

/**
 * Animation hook that works with position-based state management.
 * @param {Array} nodes - Current React Flow nodes (for reading IDs and positions)
 * @param {Array} edges - Current edges (for layout algorithms)
 * @param {Function} setNodePositions - Updates position map: setNodePositions(prev => ({ ...prev, ...newPositions }))
 */
export function useFlowAnimation(nodes, edges, setNodePositions) {
  const { setViewport, getViewport } = useReactFlow();
  const animationFrameRef = useRef(null);
  const [isAnimating, setIsAnimating] = useState(false);

  const animateToPositions = useCallback((targetPositionMap) => {
    if (nodes.length === 0) return;

    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }

    setIsAnimating(true);

    const startPositionMap = {};
    nodes.forEach(n => {
      startPositionMap[n.id] = { ...n.position };
    });

    const targetPositions = nodes.map(n => targetPositionMap[n.id] || n.position);

    const initialViewport = getViewport();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const targetViewport = calculateFitViewport(targetPositions, viewportWidth, viewportHeight, 0.1);

    const duration = 1000;
    const startTime = Date.now();

    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);

      let maxRemaining = 0;
      const newPositions = {};

      nodes.forEach(n => {
        const start = startPositionMap[n.id];
        const target = targetPositionMap[n.id];
        if (!start || !target) return;

        const remainingX = Math.abs((target.x - start.x) * (1 - eased));
        const remainingY = Math.abs((target.y - start.y) * (1 - eased));
        maxRemaining = Math.max(maxRemaining, remainingX, remainingY);

        const done = maxRemaining < 0.5 && progress > 0.5;
        newPositions[n.id] = {
          x: done ? target.x : start.x + (target.x - start.x) * eased,
          y: done ? target.y : start.y + (target.y - start.y) * eased,
        };
      });

      setNodePositions(prev => ({ ...prev, ...newPositions }));

      setViewport({
        x: initialViewport.x + (targetViewport.x - initialViewport.x) * eased,
        y: initialViewport.y + (targetViewport.y - initialViewport.y) * eased,
        zoom: initialViewport.zoom + (targetViewport.zoom - initialViewport.zoom) * eased,
      }, { duration: 0 });

      if (progress < 1 && maxRemaining >= 0.5) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        const finalPositions = {};
        nodes.forEach(n => {
          if (targetPositionMap[n.id]) {
            finalPositions[n.id] = targetPositionMap[n.id];
          }
        });
        setNodePositions(prev => ({ ...prev, ...finalPositions }));
        animationFrameRef.current = null;
        setIsAnimating(false);
      }
    };

    animationFrameRef.current = requestAnimationFrame(animate);
  }, [nodes, setNodePositions, setViewport, getViewport]);

  const randomizePositions = useCallback(() => {
    const targetMap = {};
    nodes.forEach(n => {
      targetMap[n.id] = { x: Math.random() * 1500, y: Math.random() * 1500 };
    });
    animateToPositions(targetMap);
  }, [nodes, animateToPositions]);

  const applyAvsdfPositions = useCallback(() => {
    const targetMap = applyAvsdfLayout(nodes, edges, { nodeSeparation: 120 });
    animateToPositions(targetMap);
  }, [nodes, edges, animateToPositions]);

  const applyColaPositions = useCallback(() => {
    const targetMap = applyColaLayout(nodes, edges, {
      edgeLength: 150, nodeSpacing: 90, maxSimulationTime: 4000,
    });
    animateToPositions(targetMap);
  }, [nodes, edges, animateToPositions]);

  const applyFcosePositions = useCallback(() => {
    const targetMap = applyFcoseLayout(nodes, edges, {
      quality: 'proof',
      nodeSeparation: 200,
      idealEdgeLength: 300,
      nodeRepulsion: 50000,
      gravity: 0.05,
      gravityRange: 5.0,
      numIter: 5000,
    });
    animateToPositions(targetMap);
  }, [nodes, edges, animateToPositions]);

  useEffect(() => {
    return () => {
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
    isAnimating,
  };
}
