/**
 * Pure layout for the published graph. Positions are deterministic functions of
 * the data (no simulation, no randomness), so a given snapshot always draws the
 * same picture and thousands of paged-in concepts stay cheap.
 */

const GOLDEN_ANGLE = 2.399963229728653;
const CONCEPT_SPACING = 17;
const CONCEPT_RADIUS = 7;
const CAPTION_ROOM = 30;
const GROUP_GAP = 60;

const clusterRadius = (count) => CONCEPT_SPACING * Math.sqrt(count) + CONCEPT_RADIUS + 10;
const closedGroupRadius = (count) => Math.min(70, 20 + 5 * Math.sqrt(count));

/** Centres for clusters of the given radii, spread around a circle without overlap. */
function placeAnchors(radii) {
  if (radii.length === 0) return [];
  if (radii.length === 1) return [{ x: 0, y: 0 }];
  const widths = radii.map((r) => 2 * r + GROUP_GAP);
  const total = widths.reduce((sum, w) => sum + w, 0);
  let circle = total / (2 * Math.PI);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    let used = 0;
    const angles = widths.map((w) => {
      const angle = ((used + w / 2) / total) * 2 * Math.PI;
      used += w;
      return angle;
    });
    const points = angles.map((angle) => ({ x: Math.cos(angle) * circle, y: Math.sin(angle) * circle }));
    const clear = points.every((point, index) => {
      const next = (index + 1) % points.length;
      if (next === index) return true;
      const gap = Math.hypot(point.x - points[next].x, point.y - points[next].y);
      return gap >= radii[index] + radii[next] + GROUP_GAP / 2;
    });
    if (clear) return points;
    circle *= 1.12;
  }
  return radii.map((_, index) => {
    const angle = (index / radii.length) * 2 * Math.PI;
    return { x: Math.cos(angle) * circle, y: Math.sin(angle) * circle };
  });
}

function boundsOf(items) {
  if (items.length === 0) return { x: -100, y: -100, width: 200, height: 200 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    minX = Math.min(minX, item.x - item.r);
    maxX = Math.max(maxX, item.x + item.r);
    minY = Math.min(minY, item.y - item.r - (item.caption ? CAPTION_ROOM : 0));
    maxY = Math.max(maxY, item.y + item.r);
  }
  const pad = 40;
  return { x: minX - pad, y: minY - pad, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad };
}

/**
 * The concepts a group currently contributes to the drawing.
 * `drawn` is false for a closed group of a large snapshot (it is one node).
 */
export function groupMembers({ overview, group, openGroups, groupStates }) {
  if (overview.small) {
    const concepts = (overview.concepts ?? []).filter((concept) => concept.groups.includes(group.key));
    return { drawn: true, concepts, total: concepts.length };
  }
  if (!openGroups.includes(group.key)) return { drawn: false, concepts: [], total: group.count };
  const state = groupStates[group.key];
  return { drawn: true, concepts: state?.concepts ?? [], total: state?.total ?? group.count };
}

/** Groups as clusters of concepts (open) or single nodes (closed) with aggregated links between them. */
export function buildOverviewScene({ overview, openGroups, groupStates }) {
  const groups = overview.grouping.groups;
  const members = groups.map((group) => groupMembers({ overview, group, openGroups, groupStates }));
  const radii = groups.map((group, index) =>
    members[index].drawn
      ? clusterRadius(Math.max(members[index].concepts.length, 1))
      : closedGroupRadius(group.count),
  );
  const anchors = placeAnchors(radii);

  const nodes = [];
  const clusters = [];
  const anchorByKey = new Map();
  groups.forEach((group, index) => {
    const { x, y } = anchors[index];
    const r = radii[index];
    anchorByKey.set(group.key, { x, y, r });
    clusters.push({ key: group.key, label: group.label, count: group.count, x, y, r, drawn: members[index].drawn, caption: true });
    members[index].concepts.forEach((concept, order) => {
      const angle = order * GOLDEN_ANGLE;
      const distance = CONCEPT_SPACING * Math.sqrt(order + 0.5);
      nodes.push({
        id: `${group.key}:${concept.uuid}`,
        uuid: concept.uuid,
        label: concept.label,
        type_name: concept.type_name,
        group: group.key,
        x: x + Math.cos(angle) * distance,
        y: y + Math.sin(angle) * distance,
        r: CONCEPT_RADIUS,
      });
    });
  });

  const bundles = (overview.group_links ?? [])
    .filter((link) => anchorByKey.has(link.from) && anchorByKey.has(link.to) && link.from !== link.to)
    .map((link) => {
      const from = anchorByKey.get(link.from);
      const to = anchorByKey.get(link.to);
      return { id: `${link.from}>${link.to}`, from: link.from, to: link.to, count: link.count, x1: from.x, y1: from.y, x2: to.x, y2: to.y };
    });

  return { kind: 'overview', clusters, nodes, bundles, edges: [], bounds: boundsOf(clusters) };
}

const RING_BASE = 170;
const RING_STEP = 95;
const NODE_ARC = 78;

/** One concept in the middle with its direct neighbours around it and the real relationships as arrows. */
export function buildFocusScene({ concept, relationships }) {
  const center = { id: `focus:${concept.uuid}`, uuid: concept.uuid, label: concept.label, type_name: concept.type_name, x: 0, y: 0, r: 16, focus: true };
  const nodes = [center];
  const placed = new Map();

  const neighbours = [];
  for (const relationship of relationships) {
    if (relationship.other.uuid !== concept.uuid && !placed.has(relationship.other.uuid)) {
      placed.set(relationship.other.uuid, null);
      neighbours.push(relationship.other);
    }
  }

  let index = 0;
  for (let ring = 0; index < neighbours.length; ring += 1) {
    const radius = RING_BASE + ring * RING_STEP;
    const capacity = Math.max(6, Math.floor((2 * Math.PI * radius) / NODE_ARC));
    const inRing = Math.min(capacity, neighbours.length - index);
    for (let slot = 0; slot < inRing; slot += 1) {
      const other = neighbours[index + slot];
      const angle = (slot / inRing) * 2 * Math.PI - Math.PI / 2 + (ring % 2) * (Math.PI / capacity);
      const node = {
        id: `n:${other.uuid}`,
        uuid: other.uuid,
        label: other.label,
        type_name: other.type_name,
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        r: 11,
      };
      placed.set(other.uuid, node);
      nodes.push(node);
    }
    index += inRing;
  }

  const seenPairs = new Map();
  const edges = relationships
    .filter((relationship) => placed.get(relationship.other.uuid))
    .map((relationship) => {
      const other = placed.get(relationship.other.uuid);
      const outgoing = relationship.direction === 'outgoing';
      const from = outgoing ? center : other;
      const to = outgoing ? other : center;
      const slot = seenPairs.get(other.uuid) ?? 0;
      seenPairs.set(other.uuid, slot + 1);
      return {
        id: relationship.uuid,
        label: relationship.label,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        fromR: from.r,
        toR: to.r,
        slot,
      };
    });

  return { kind: 'focus', clusters: [], nodes, bundles: [], edges, bounds: boundsOf(nodes) };
}
