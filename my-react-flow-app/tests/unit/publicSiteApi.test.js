import { describe, expect, it } from 'vitest';

import {
  buildPublicPath,
  parseChosenDomains,
  serializeChosenDomains,
  toFlowGraph,
} from '../../src/public/publicApi';

describe('public site request paths', () => {
  it('asks for exactly the domains the visitor picked', () => {
    expect(buildPublicPath('/knowledgebases/music/graph', ['jazz', 'rock']))
      .toBe('/public/knowledgebases/music/graph?domain=jazz&domain=rock');
  });

  it('escapes a domain so a value with punctuation cannot alter the query', () => {
    expect(buildPublicPath('/knowledgebases/music/graph', ['jazz & blues']))
      .toBe('/public/knowledgebases/music/graph?domain=jazz+%26+blues');
  });

  it('omits the parameter entirely when nothing was picked', () => {
    expect(buildPublicPath('/knowledgebases/music/domains', []))
      .toBe('/public/knowledgebases/music/domains');
  });
});

describe('the chosen domains live in the URL', () => {
  it('round-trips a pick so the view can be shared and re-entered', () => {
    const search = serializeChosenDomains(['jazz', 'rock']);

    expect(parseChosenDomains(new URLSearchParams(search))).toEqual(['jazz', 'rock']);
  });

  it('reads no pick as an empty pick rather than as "everything"', () => {
    expect(parseChosenDomains(new URLSearchParams(''))).toEqual([]);
  });

  it('drops blanks and duplicates so the request stays canonical', () => {
    const params = new URLSearchParams('domain=jazz&domain=&domain=jazz&domain=rock');

    expect(parseChosenDomains(params)).toEqual(['jazz', 'rock']);
  });
});

describe('graph to React Flow', () => {
  const graph = {
    concepts: [
      { concept_uuid: 'c-1', label: 'Bebop', type_name: 'genre', position_x: 10, position_y: 20 },
      { concept_uuid: 'c-2', label: 'Miles', type_name: 'musician' },
    ],
    arrows: [
      { arrow_uuid: 'a-1', source_concept_uuid: 'c-1', target_concept_uuid: 'c-2', label_forward: 'played by' },
    ],
  };

  it('keeps the exact concept uuids as node ids so links resolve by identity', () => {
    expect(toFlowGraph(graph).nodes.map((node) => node.id)).toEqual(['c-1', 'c-2']);
  });

  it('carries the stored position through and defaults a missing one', () => {
    const [withPosition, without] = toFlowGraph(graph).nodes;

    expect(withPosition.position).toEqual({ x: 10, y: 20 });
    expect(without.position).toEqual({ x: 0, y: 0 });
  });

  it('marks every node undraggable and unselectable-for-editing', () => {
    // The public view is a reader, not an editor: nothing here may move or be
    // connected, and no node exposes a handle to drag a new edge from.
    for (const node of toFlowGraph(graph).nodes) {
      expect(node.draggable).toBe(false);
      expect(node.connectable).toBe(false);
    }
  });

  it('drops an arrow whose endpoint is missing instead of rendering a dangling edge', () => {
    const dangling = {
      concepts: [{ concept_uuid: 'c-1', label: 'Bebop' }],
      arrows: [{ arrow_uuid: 'a-x', source_concept_uuid: 'c-1', target_concept_uuid: 'gone' }],
    };

    expect(toFlowGraph(dangling).edges).toEqual([]);
  });

  it('survives an empty graph without inventing nodes', () => {
    expect(toFlowGraph({ concepts: [], arrows: [] })).toEqual({ nodes: [], edges: [] });
    expect(toFlowGraph(null)).toEqual({ nodes: [], edges: [] });
  });
});
