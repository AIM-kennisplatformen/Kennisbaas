import { getFontEmbedCSS } from 'html-to-image';

const PADDING = 24;
const PIXEL_RATIO = 2;
const MAX_SIDE = 8192;
const MAX_PIXELS = 16_000_000;
const SVG_NS = 'http://www.w3.org/2000/svg';
const OMIT = '.react-flow__handle, .react-flow__edge-interaction, .react-flow__edgeupdater, .react-flow__nodesselection, .react-flow__selection';

// Freeze the selected markup before a collaborator or Cut can change it.
function cloneForExport(source) {
  if (source.nodeType === Node.TEXT_NODE) return source.cloneNode();
  if (!(source instanceof Element) || source.matches(OMIT)) return null;
  const clone = source.cloneNode(false);
  clone.style.setProperty('animation', 'none', 'important');
  clone.style.setProperty('transition', 'none', 'important');
  clone.classList.remove('selected');
  for (const child of source.childNodes) {
    const copied = cloneForExport(child);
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
  const definitions = document.createElementNS(SVG_NS, 'defs');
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
          const marker = cloneForExport(original);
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

function readExportStyles() {
  const rules = [];
  for (const sheet of document.styleSheets) {
    if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches)) continue;
    // App styles are bundled on the same origin. Ignore unrelated stylesheets
    // whose rules the browser does not allow us to read.
    let cssRules;
    try {
      cssRules = sheet.cssRules;
    } catch (error) {
      if (error.name !== 'SecurityError') throw error;
      continue;
    }
    for (const rule of cssRules) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) rules.push(rule.cssText);
    }
  }
  return rules.join('\n');
}

async function rasterizeFrame(frame, width, height, css, rootFontSize) {
  // An SVG loaded as an image cannot load the page's stylesheets or fonts.
  // Embed the shared rules once, with font files inlined, instead of copying
  // every computed declaration onto every card and arrow descendant.
  const fontCSS = await getFontEmbedCSS(frame, { preferredFontFormat: 'woff2' });
  const style = document.createElement('style');
  style.textContent = `${css}\n${fontCSS}`;
  frame.prepend(style);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.style.fontSize = rootFontSize;
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const content = document.createElementNS(SVG_NS, 'foreignObject');
  content.setAttribute('width', '100%');
  content.setAttribute('height', '100%');
  content.append(frame);
  svg.append(content);

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = width * PIXEL_RATIO;
  canvas.height = height * PIXEL_RATIO;
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The graph image could not be encoded');
  return blob;
}

/**
 * Snapshot selected rendered cards and their internal relations, then encode a
 * PNG without touching the live viewport. All DOM reads and cloning happen
 * synchronously before the first await, so the rasterizer never needs the live
 * source again. Offscreen mounted cards are included.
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
  scene.className = viewport.className;
  Object.assign(scene.style, { position: 'absolute', inset: '0', transformOrigin: '0 0' });
  const svg = document.createElementNS(SVG_NS, 'svg');
  Object.assign(svg.style, { position: 'absolute', overflow: 'visible', width: '1px', height: '1px' });
  scene.append(svg);
  const edges = [];
  for (const source of flow.querySelectorAll('.react-flow__edge[data-id]')) {
    if (!wantedEdges.has(source.dataset.id)) continue;
    // getBBox includes the curved path and its label, even when distance styling
    // currently makes the label transparent. These coordinates are flow-space.
    includeBounds(bounds, source.getBBox());
    const edge = cloneForExport(source);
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
    const node = cloneForExport(source);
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
  const frameWidth = Math.max(1, Math.floor(width * scale));
  const frameHeight = Math.max(1, Math.floor(height * scale));
  const frame = document.createElement('div');
  frame.className = flow.className;
  if (flow.closest('.dark')) frame.classList.add('dark');
  // Preserve the cascade inherited from the live canvas's ancestors.
  const inherited = getComputedStyle(flow);
  for (const property of inherited) {
    if (property.startsWith('--')) frame.style.setProperty(property, inherited.getPropertyValue(property));
  }
  frame.style.fontFamily = inherited.fontFamily;
  frame.style.fontSize = inherited.fontSize;
  frame.style.lineHeight = inherited.lineHeight;
  frame.style.direction = inherited.direction;
  Object.assign(frame.style, {
    position: 'relative', overflow: 'hidden', backgroundColor: 'white',
    width: `${frameWidth}px`, height: `${frameHeight}px`,
  });
  frame.append(scene);
  return rasterizeFrame(frame, frameWidth, frameHeight, readExportStyles(), getComputedStyle(document.documentElement).fontSize);
}
