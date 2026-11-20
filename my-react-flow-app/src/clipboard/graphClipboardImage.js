import { toBlob } from 'html-to-image';

const PADDING = 24;
const PIXEL_RATIO = 2;
const MAX_SIDE = 8192;
const MAX_PIXELS = 16_000_000;
const OMIT = '.react-flow__handle, .react-flow__edge-interaction, .react-flow__edgeupdater, .react-flow__nodesselection, .react-flow__selection';

// Freeze only the selected DOM, before font loading or image encoding can yield
// to a collaborator's edit or a cut removing the source cards. Computed styles
// also retain variables inherited from the live canvas's ancestors.
function cloneStyled(source) {
  if (source.nodeType === Node.TEXT_NODE) return source.cloneNode();
  if (!(source instanceof Element) || source.matches(OMIT)) return null;
  const clone = source.cloneNode(false);
  const style = getComputedStyle(source);
  for (const property of style) clone.style.setProperty(property, style.getPropertyValue(property));
  clone.style.setProperty('animation', 'none', 'important');
  clone.style.setProperty('transition', 'none', 'important');
  clone.classList.remove('selected');
  for (const child of source.childNodes) {
    const copied = cloneStyled(child);
    if (copied) clone.append(copied);
  }
  return clone;
}

function neutralNode(clone) {
  const group = clone.querySelector('[role="group"]');
  if (group) group.style.opacity = '1';
  const card = clone.querySelector('[data-graph-card]');
  if (!card) return;
  Object.assign(card.style, {
    transform: 'none', scale: 'none', translate: 'none', rotate: 'none',
    backgroundColor: card.dataset.unplaced ? '#fdf3c4' : '#f7f3ed',
    boxShadow: '0 1px 3px rgb(0 0 0 / 0.1)',
    color: '#292524',
  });
  // Keep the type badge and unfinished typography, but not distance-muted text.
  for (const text of card.querySelectorAll('[data-graph-title], [data-subtitle-attribute]')) {
    text.style.color = text.hasAttribute('data-graph-title') ? '#292524' : '#78716c';
    text.style.opacity = '1';
  }
}

function includeBounds(bounds, box) {
  bounds.left = Math.min(bounds.left, box.x);
  bounds.top = Math.min(bounds.top, box.y);
  bounds.right = Math.max(bounds.right, box.x + box.width);
  bounds.bottom = Math.max(bounds.bottom, box.y + box.height);
}

function neutralEdge(clone) {
  for (const path of clone.querySelectorAll('.react-flow__edge-path')) {
    path.style.stroke = '#a8a29e';
    path.style.strokeWidth = '1';
    path.style.opacity = '1';
  }
  for (const label of clone.querySelectorAll('.react-flow__edge-text')) {
    label.style.opacity = '1';
    label.style.fill = '#666';
  }
  for (const background of clone.querySelectorAll('.react-flow__edge-textbg')) {
    background.style.fill = 'white';
    background.style.fillOpacity = '0.8';
  }
}

function copyMarkers(flow, edges, svg) {
  const definitions = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  const prefix = `clipboard-${crypto.randomUUID()}`;
  const copied = new Map();
  const originals = new Map(Array.from(flow.querySelectorAll('marker'), (marker) => [marker.id, marker]));
  for (const edge of edges) {
    for (const path of edge.querySelectorAll('.react-flow__edge-path')) {
      for (const property of ['marker-start', 'marker-end']) {
        const reference = path.style.getPropertyValue(property) || path.getAttribute(property);
        const id = reference?.match(/#([^)'"\s]+)/)?.[1];
        if (!id) continue;
        let nextId = copied.get(id);
        if (!nextId) {
          const original = originals.get(id);
          if (!original) throw new Error('The copied relation has no arrowhead definition');
          const marker = cloneStyled(original);
          nextId = `${prefix}-${copied.size}`;
          marker.id = nextId;
          for (const shape of marker.querySelectorAll('path, polyline, polygon')) {
            shape.style.fill = '#a8a29e';
            shape.style.stroke = '#a8a29e';
          }
          definitions.append(marker);
          copied.set(id, nextId);
        }
        path.setAttribute(property, `url(#${nextId})`);
        path.style.setProperty(property, `url(#${nextId})`);
      }
    }
  }
  svg.prepend(definitions);
}

/**
 * Snapshot selected rendered cards and their internal relations, then encode a
 * PNG without touching the live viewport. All DOM reads and cloning happen
 * synchronously before the first await, so Cut can safely remove its originals
 * after the clipboard write settles. Offscreen mounted cards are included.
 */
export async function captureGraphPng(flow, { nodeIds, edgeIds }) {
  const viewport = flow?.querySelector('.react-flow__viewport');
  if (!viewport || nodeIds.length === 0) throw new Error('No graph is available to copy as an image');
  const origin = viewport.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
  if (!(zoom > 0)) throw new Error('The graph viewport has no usable scale');
  const wantedNodes = new Set(nodeIds);
  const wantedEdges = new Set(edgeIds);
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const scene = document.createElement('div');
  Object.assign(scene.style, { position: 'absolute', inset: '0', transformOrigin: '0 0' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  Object.assign(svg.style, { position: 'absolute', overflow: 'visible', width: '1px', height: '1px' });
  scene.append(svg);
  const edges = [];
  for (const source of flow.querySelectorAll('.react-flow__edge[data-id]')) {
    if (!wantedEdges.has(source.dataset.id)) continue;
    // getBBox includes the curved path and its label, even when distance styling
    // currently makes the label transparent. These coordinates are flow-space.
    includeBounds(bounds, source.getBBox());
    const edge = cloneStyled(source);
    neutralEdge(edge);
    svg.append(edge);
    edges.push(edge);
  }
  if (edges.length !== wantedEdges.size) throw new Error('A copied relation is not rendered');
  copyMarkers(flow, edges, svg);
  let found = 0;
  for (const source of flow.querySelectorAll('.react-flow__node[data-id]')) {
    if (!wantedNodes.has(source.dataset.id)) continue;
    const rect = source.getBoundingClientRect();
    const x = (rect.left - origin.left) / zoom;
    const y = (rect.top - origin.top) / zoom;
    includeBounds(bounds, { x, y, width: source.offsetWidth, height: source.offsetHeight });
    const node = cloneStyled(source);
    Object.assign(node.style, {
      position: 'absolute', left: '0', top: '0',
      transform: `translate(${x}px, ${y}px)`,
      outline: 'none', boxShadow: 'none',
    });
    neutralNode(node);
    scene.append(node);
    found += 1;
  }
  if (found !== wantedNodes.size) throw new Error('A copied concept is not rendered');
  const width = Math.ceil(bounds.right - bounds.left + PADDING * 2);
  const height = Math.ceil(bounds.bottom - bounds.top + PADDING * 2);
  const scale = Math.min(1, MAX_SIDE / (width * PIXEL_RATIO), MAX_SIDE / (height * PIXEL_RATIO),
    Math.sqrt(MAX_PIXELS / (width * height * PIXEL_RATIO ** 2)));
  scene.style.transform = `matrix(${scale}, 0, 0, ${scale}, ${(PADDING - bounds.left) * scale}, ${(PADDING - bounds.top) * scale})`;
  const frame = document.createElement('div');
  Object.assign(frame.style, {
    position: 'relative', overflow: 'hidden', backgroundColor: 'white',
    width: `${Math.max(1, Math.floor(width * scale))}px`, height: `${Math.max(1, Math.floor(height * scale))}px`,
  });
  frame.append(scene);
  const holder = document.createElement('div');
  holder.setAttribute('aria-hidden', 'true');
  holder.inert = true;
  Object.assign(holder.style, { position: 'fixed', left: '-100000px', top: '0', pointerEvents: 'none' });
  holder.append(frame);
  document.body.append(holder);
  try {
    await document.fonts.ready;
    const blob = await toBlob(frame, { pixelRatio: PIXEL_RATIO, preferredFontFormat: 'woff2' });
    if (!blob) throw new Error('The graph image could not be encoded');
    return blob;
  } finally {
    holder.remove();
  }
}
