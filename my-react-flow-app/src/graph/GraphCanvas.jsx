import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize, Minus, Plus } from 'lucide-react';

import { createCanvasController, DEFAULT_MAX_ZOOM, DEFAULT_MIN_ZOOM } from './canvasController';
import { ConnectionLayer } from './connection/ConnectionLayer';
import { useOptionalGraphApi } from './GraphApiContext';
import { createGraphApi } from './graphApi';
import './graphCanvas.css';

/**
 * React Flow–shaped canvas on AntV G6 (plans/g6-port-contract.md §3).
 *
 * The `nodes`/`edges` props stay the model; G6 only draws. Each node is a G6
 * `html` node whose content is a host `<div data-graph-node>` created here;
 * the `nodeTypes` component is rendered into that host with `createPortal`, so
 * cards keep every context of this React tree (Jotai, Yjs, Router, Tooltip).
 * Gestures, selection and the viewport live in `canvasController.js`.
 */

const EMPTY = [];
const BACKGROUND_GAP = 20;

function DefaultNodeCard({ data }) {
  return <div className="graph-canvas__default-node">{data?.label ?? ''}</div>;
}

function createHost(id) {
  const host = document.createElement('div');
  host.className = 'graph-node';
  host.setAttribute('data-graph-node', '');
  host.setAttribute('data-id', id);
  host.setAttribute('data-testid', 'graph-node');
  host.setAttribute('data-selected', 'false');
  host.setAttribute('data-dragging', 'false');
  // G's HTML layer is `pointer-events: none` (inherited); the card itself must
  // take events. `max-content` keeps the card at its own width instead of the
  // G6 node size, so the measurement can report it.
  Object.assign(host.style, {
    position: 'absolute',
    left: '0px',
    top: '0px',
    width: 'max-content',
    pointerEvents: 'auto',
  });
  return host;
}

const NodePortal = memo(function NodePortal({ host, component, id, type, data, selected, dragging, isConnectable }) {
  const Card = component;
  return createPortal(
    <Card id={id} type={type} data={data} selected={selected} dragging={dragging} isConnectable={isConnectable} />,
    host,
  );
});

function GraphControls({ controllerRef }) {
  return (
    <div className="graph-controls" data-testid="graph-controls" data-graph-ui="">
      <button type="button" data-testid="graph-zoom-in" aria-label="Zoom in" title="Zoom in" onClick={() => controllerRef.current?.zoomIn()}>
        <Plus aria-hidden="true" />
      </button>
      <button type="button" data-testid="graph-zoom-out" aria-label="Zoom out" title="Zoom out" onClick={() => controllerRef.current?.zoomOut()}>
        <Minus aria-hidden="true" />
      </button>
      <button type="button" data-testid="graph-fit-view" aria-label="Fit view" title="Fit view" onClick={() => controllerRef.current?.fitView()}>
        <Maximize aria-hidden="true" />
      </button>
    </div>
  );
}

export function GraphCanvas(props) {
  const {
    nodes = EMPTY,
    edges = EMPTY,
    nodeTypes,
    className,
    style,
    controls = false,
    background = false,
    minZoom = DEFAULT_MIN_ZOOM,
    maxZoom = DEFAULT_MAX_ZOOM,
    nodesConnectable = true,
    onConnect,
    onConnectStart,
    onConnectEnd,
    isValidConnection,
    children,
  } = props;

  const contextApi = useOptionalGraphApi();
  const [fallbackApi] = useState(createGraphApi);
  const api = contextApi ?? fallbackApi;

  const rootRef = useRef(null);
  const surfaceRef = useRef(null);
  const overlayRef = useRef(null);
  const backgroundRef = useRef(null);
  const controllerRef = useRef(null);
  const propsRef = useRef(props);
  const hostsRef = useRef(null);
  if (hostsRef.current === null) hostsRef.current = new Map();
  const [ready, setReady] = useState(false);

  // Declared first so every later effect and every event handler sees this
  // commit's props.
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const getHost = useCallback((id) => {
    const key = String(id);
    let host = hostsRef.current.get(key);
    if (!host) {
      host = createHost(key);
      hostsRef.current.set(key, host);
    }
    return host;
  }, []);

  const releaseHost = useCallback((id) => {
    hostsRef.current.delete(String(id));
  }, []);

  useLayoutEffect(() => {
    const controller = createCanvasController({
      root: rootRef.current,
      surface: surfaceRef.current,
      selectionLayer: overlayRef.current,
      api,
      getProps: () => propsRef.current,
      getHost,
      releaseHost,
      onReadyChange: setReady,
    });
    controllerRef.current = controller;
    controller.setModel(propsRef.current.nodes ?? EMPTY, propsRef.current.edges ?? EMPTY);
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [api, getHost, releaseHost]);

  useLayoutEffect(() => {
    controllerRef.current?.setModel(nodes, edges);
  }, [nodes, edges]);

  useLayoutEffect(() => {
    controllerRef.current?.setZoomRange(minZoom, maxZoom);
  }, [minZoom, maxZoom]);

  // Public-view dot background that follows the viewport (React Flow
  // `<Background />`). Drawn in DOM behind the canvas, never on it.
  useEffect(() => {
    if (!background) return undefined;
    const update = (viewport) => {
      const element = backgroundRef.current;
      if (!element) return;
      const gap = BACKGROUND_GAP * viewport.zoom;
      const radius = Math.max(0.5, viewport.zoom * 0.5);
      element.style.backgroundSize = `${gap}px ${gap}px`;
      element.style.backgroundPosition = `${viewport.x % gap}px ${viewport.y % gap}px`;
      element.style.backgroundImage = `radial-gradient(circle at ${radius}px ${radius}px, var(--graph-background-dot-color, #91919a) ${radius}px, transparent ${radius}px)`;
    };
    update(api.getViewport());
    return api.onViewportChange(update);
  }, [api, background]);

  return (
    <div
      ref={rootRef}
      className={className ? `graph-canvas ${className}` : 'graph-canvas'}
      style={style}
      data-testid="graph-canvas"
      data-graph-ready={ready ? 'true' : 'false'}
      tabIndex={0}
    >
      {background ? <div ref={backgroundRef} className="graph-canvas__background" aria-hidden="true" /> : null}
      <div ref={surfaceRef} className="graph-canvas__surface-host" />
      <div ref={overlayRef} className="graph-canvas__overlay" />
      {nodes.map((node) => {
        const id = String(node.id);
        const type = node.type ?? 'default';
        const Component = nodeTypes?.[type] ?? nodeTypes?.default ?? DefaultNodeCard;
        return (
          <NodePortal
            key={id}
            host={getHost(id)}
            component={Component}
            id={node.id}
            type={type}
            data={node.data}
            selected={node.selected === true}
            dragging={node.dragging === true}
            isConnectable={nodesConnectable}
          />
        );
      })}
      <ConnectionLayer
        containerRef={rootRef}
        api={api}
        enabled={nodesConnectable}
        onConnectStart={onConnectStart}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
      />
      {controls ? <GraphControls controllerRef={controllerRef} /> : null}
      {children}
    </div>
  );
}

export default GraphCanvas;
