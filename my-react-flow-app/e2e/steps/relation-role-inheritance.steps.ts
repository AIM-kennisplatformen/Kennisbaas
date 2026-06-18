import { randomUUID } from 'crypto';

import { expect } from '@playwright/test';

import { When, Then } from '../fixtures/test';
import type { UserSession } from '../fixtures/test';
import { apiGetStructuredGraph, apiPostJson } from '../support/api-helpers';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type CreatedConcept = { concept_uuid: string; type_name: string; label: string };

type GraphArrow = Record<string, unknown> & {
  arrow_uuid: string;
  source_concept_uuid: string;
  target_concept_uuid: string;
};

type GraphConcept = Record<string, unknown> & { concept_uuid: string };

type StructuredGraphResponse = { concepts: GraphConcept[]; arrows: GraphArrow[] };

type RelationRoleStepState = {
  createdConcepts: CreatedConcept[];
  createdArrowUuid?: string;
  expectedSourceUuid?: string;
  expectedTargetUuid?: string;
};

const relationRoleState = new WeakMap<Map<string, UserSession>, RelationRoleStepState>();

function getRelationRoleState(userSessions: Map<string, UserSession>): RelationRoleStepState {
  let state = relationRoleState.get(userSessions);
  if (!state) {
    state = { createdConcepts: [] };
    relationRoleState.set(userSessions, state);
  }
  return state;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function activeTeamSlug(userSessions: Map<string, UserSession>): string {
  const slug = userSessions.values().next().value?.teamSlug;
  if (!slug) {
    throw new Error('No active team slug for the current scenario');
  }
  return slug;
}

async function createConcept(
  teamSlug: string,
  typeName: string,
  label: string,
): Promise<CreatedConcept> {
  const conceptUuid = randomUUID();
  const response = await apiPostJson<Record<string, unknown>, Record<string, unknown>>(
    `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/concepts`,
    {
      concept_uuid: conceptUuid,
      type_name: typeName,
      label,
      description: 'role-inheritance regression concept',
      position_x: 0,
      position_y: 0,
      attributes: {},
    },
  );
  expect(
    response.status,
    `creating ${typeName} concept failed: ${response.body.toString('utf-8')}`,
  ).toBe(200);
  return { concept_uuid: conceptUuid, type_name: typeName, label };
}

When('I create a {string} concept {string}', async ({ userSessions }, typeName: string, label: string) => {
  const teamSlug = activeTeamSlug(userSessions);
  const state = getRelationRoleState(userSessions);
  if (state.createdConcepts.length >= 2) {
    state.createdConcepts = [];
    state.createdArrowUuid = undefined;
    state.expectedSourceUuid = undefined;
    state.expectedTargetUuid = undefined;
  }
  state.createdConcepts.push(await createConcept(teamSlug, typeName, label));
});

When('I create an arrow between those two concepts', async ({ userSessions }) => {
  const teamSlug = activeTeamSlug(userSessions);
  const state = getRelationRoleState(userSessions);
  expect(state.createdConcepts.length, 'two concepts must be created before the arrow').toBe(2);

  const [source, target] = state.createdConcepts;
  state.createdArrowUuid = randomUUID();
  state.expectedSourceUuid = source.concept_uuid;
  state.expectedTargetUuid = target.concept_uuid;

  const response = await apiPostJson<Record<string, unknown>, GraphArrow>(
    `${BACKEND_URL}/teams/${encodeURIComponent(teamSlug)}/arrows`,
    {
      arrow_uuid: state.createdArrowUuid,
      source_concept_uuid: source.concept_uuid,
      target_concept_uuid: target.concept_uuid,
      label_forward: 'relates to',
      label_backward: 'related from',
      description: 'role-inheritance regression edge',
    },
  );
  expect(
    response.status,
    `creating arrow failed: ${response.body.toString('utf-8')}`,
  ).toBe(200);

  // The POST response is itself produced by _arrow_to_response (the hydration
  // path), so assert the role players survived the create-time readback too.
  expect(isUuid(response.json.source_concept_uuid)).toBe(true);
  expect(isUuid(response.json.target_concept_uuid)).toBe(true);
  expect(String(response.json.source_concept_uuid)).toBe(state.expectedSourceUuid);
  expect(String(response.json.target_concept_uuid)).toBe(state.expectedTargetUuid);
});

Then(
  'the created arrow is present with matching source and target concept UUIDs',
  async ({ userSessions }) => {
    const teamSlug = activeTeamSlug(userSessions);
    const state = getRelationRoleState(userSessions);
    const graph = await apiGetStructuredGraph(BACKEND_URL, teamSlug);
    const response = graph.json as StructuredGraphResponse;
    const arrow = response.arrows.find((a) => String(a.arrow_uuid) === state.createdArrowUuid);

    expect(arrow, `arrow ${state.createdArrowUuid} missing from /graph readback`).toBeTruthy();
    // Core regression assertion: inherited, polymorphic role players hydrated
    // to real UUIDs (not str(arrow.source) fallbacks).
    expect(isUuid(arrow!.source_concept_uuid)).toBe(true);
    expect(isUuid(arrow!.target_concept_uuid)).toBe(true);
    expect(String(arrow!.source_concept_uuid)).toBe(state.expectedSourceUuid);
    expect(String(arrow!.target_concept_uuid)).toBe(state.expectedTargetUuid);
  },
);

Then(
  "the created arrow's source and target reference existing concepts",
  async ({ userSessions }) => {
    const teamSlug = activeTeamSlug(userSessions);
    const state = getRelationRoleState(userSessions);
    const graph = await apiGetStructuredGraph(BACKEND_URL, teamSlug);
    const response = graph.json as StructuredGraphResponse;
    const conceptUuids = new Set(response.concepts.map((c) => String(c.concept_uuid)));
    const arrow = response.arrows.find((a) => String(a.arrow_uuid) === state.createdArrowUuid);

    expect(arrow, `arrow ${state.createdArrowUuid} missing from /graph readback`).toBeTruthy();
    expect(conceptUuids.has(String(arrow!.source_concept_uuid))).toBe(true);
    expect(conceptUuids.has(String(arrow!.target_concept_uuid))).toBe(true);
  },
);

Then(
  'every arrow references existing concepts via both role players',
  async ({ userSessions }) => {
    const teamSlug = activeTeamSlug(userSessions);
    const graph = await apiGetStructuredGraph(BACKEND_URL, teamSlug);
    const response = graph.json as StructuredGraphResponse;
    const conceptUuids = new Set(response.concepts.map((c) => String(c.concept_uuid)));

    expect(response.arrows.length, 'seeded graph should contain arrows').toBeGreaterThan(0);
    for (const arrow of response.arrows) {
      expect(isUuid(arrow.source_concept_uuid)).toBe(true);
      expect(isUuid(arrow.target_concept_uuid)).toBe(true);
      expect(conceptUuids.has(String(arrow.source_concept_uuid))).toBe(true);
      expect(conceptUuids.has(String(arrow.target_concept_uuid))).toBe(true);
    }
  },
);
