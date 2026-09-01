import { expect } from '@playwright/test';

import { Then } from '../fixtures/test';
import type { ApiTestState } from '../fixtures/test';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type GraphArrow = Record<string, unknown> & {
  arrow_uuid: string;
  source_concept_uuid: string;
  target_concept_uuid: string;
};

type GraphConcept = Record<string, unknown> & { concept_uuid: string };
type StructuredGraphResponse = { concepts: GraphConcept[]; arrows: GraphArrow[] };

function capturedGraph(apiState: ApiTestState): StructuredGraphResponse {
  if (typeof apiState.finalGraphResponse?.json === 'undefined') {
    throw new Error('No final graph readback was captured before the relation-role assertion');
  }
  return apiState.finalGraphResponse.json as StructuredGraphResponse;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function createdArrow(apiState: ApiTestState, graph: StructuredGraphResponse): GraphArrow {
  if (!apiState.createdArrowUuid) {
    throw new Error('No arrow UUID was recorded before the relation-role assertion');
  }
  const arrow = graph.arrows.find(
    (candidate) => String(candidate.arrow_uuid) === apiState.createdArrowUuid,
  );
  if (!arrow) {
    throw new Error(`Arrow ${apiState.createdArrowUuid} is missing from the final graph readback`);
  }
  return arrow;
}

Then(
  'the created arrow in the final graph readback has matching source and target concept UUIDs',
  async ({ apiState }) => {
    const arrow = createdArrow(apiState, capturedGraph(apiState));
    const [expectedSourceUuid, expectedTargetUuid] = apiState.createdConceptUuids.slice(-2);
    if (!expectedSourceUuid || !expectedTargetUuid) {
      throw new Error('Two created concept UUIDs were not recorded before the relation-role assertion');
    }

    expect(isUuid(arrow.source_concept_uuid)).toBe(true);
    expect(isUuid(arrow.target_concept_uuid)).toBe(true);
    expect(String(arrow.source_concept_uuid)).toBe(expectedSourceUuid);
    expect(String(arrow.target_concept_uuid)).toBe(expectedTargetUuid);
  },
);

Then(
  "the created arrow's source and target in the final graph readback reference existing concepts",
  async ({ apiState }) => {
    const graph = capturedGraph(apiState);
    const arrow = createdArrow(apiState, graph);
    const conceptUuids = new Set(graph.concepts.map((concept) => String(concept.concept_uuid)));

    expect(conceptUuids.has(String(arrow.source_concept_uuid))).toBe(true);
    expect(conceptUuids.has(String(arrow.target_concept_uuid))).toBe(true);
  },
);

Then(
  'every arrow in the final graph readback references existing concepts via both role players',
  async ({ apiState }) => {
    const graph = capturedGraph(apiState);
    const conceptUuids = new Set(graph.concepts.map((concept) => String(concept.concept_uuid)));

    expect(graph.arrows.length, 'Seeded graph should contain arrows').toBeGreaterThan(0);
    for (const arrow of graph.arrows) {
      expect(isUuid(arrow.source_concept_uuid)).toBe(true);
      expect(isUuid(arrow.target_concept_uuid)).toBe(true);
      expect(conceptUuids.has(String(arrow.source_concept_uuid))).toBe(true);
      expect(conceptUuids.has(String(arrow.target_concept_uuid))).toBe(true);
    }
  },
);
