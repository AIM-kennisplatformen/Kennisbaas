import { expect, request as playwrightRequest, type Page } from '@playwright/test';

import { SEED_SCHEMA_NAME } from './seed-data';
import { redactCredentials, redactDiagnosticUrl } from './logging';

export type ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};

export type JsonApiResponse<T> = ApiResponse & {
  json: T;
};

export type StructuredGraphPayload = {
  concepts: Array<Record<string, unknown>>;
  arrows: Array<Record<string, unknown>>;
  checkpoint?: { kb_id: string; data_epoch: string; applied_sequence: number; applied_batch_id: string | null };
};

export async function apiGetBinary(url: string): Promise<ApiResponse> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(url);
    const body = Buffer.from(await response.body());
    return {
      status: response.status(),
      headers: response.headers(),
      body,
    };
  } finally {
    await request.dispose();
  }
}

export async function apiPutBinary(url: string, payload: Buffer): Promise<ApiResponse> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.put(url, {
      data: payload,
      headers: {
        'Content-Type': 'application/octet-stream',
      },
    });
    const body = Buffer.from(await response.body());
    return {
      status: response.status(),
      headers: response.headers(),
      body,
    };
  } finally {
    await request.dispose();
  }
}

async function apiJsonRequest<T>(options: {
  method: 'GET' | 'POST';
  url: string;
  bearerToken?: string;
  payload?: unknown;
}): Promise<JsonApiResponse<T>> {
  const request = await playwrightRequest.newContext();
  try {
    const headers: Record<string, string> = { Accept: 'application/json', Connection: 'close' };
    if (options.bearerToken) {
      headers.Authorization = `Bearer ${options.bearerToken}`;
    }
    if (typeof options.payload !== 'undefined') {
      headers['Content-Type'] = 'application/json';
    }

    const response = options.method === 'GET'
      ? await request.get(options.url, { headers })
      : await request.post(options.url, { data: options.payload, headers });
    const body = Buffer.from(await response.body());
    let json: T;
    try {
      json = JSON.parse(body.toString('utf-8')) as T;
    } catch (error) {
      if (response.ok()) throw error;
      json = undefined as T;
    }
    return {
      status: response.status(),
      headers: response.headers(),
      body,
      json,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactCredentials(`${options.method} ${redactDiagnosticUrl(options.url)} failed: ${message}`));
  } finally {
    await request.dispose();
  }
}

export async function apiGetJson<T>(url: string): Promise<JsonApiResponse<T>> {
  return await apiJsonRequest<T>({ method: 'GET', url });
}

export async function apiPostJson<TRequest, TResponse>(url: string, payload: TRequest): Promise<JsonApiResponse<TResponse>> {
  return await apiJsonRequest<TResponse>({ method: 'POST', url, payload });
}

function requireBearerToken(token: string, tokenName: string): string {
  if (!token.trim()) {
    throw new Error(`${tokenName} is required before making an authenticated request`);
  }
  return token;
}

export async function getAuthorizedKnowledgebaseGraph(
  baseUrl: string,
  kbSlug: string,
  userToken: string,
): Promise<JsonApiResponse<StructuredGraphPayload>> {
  return await apiJsonRequest<StructuredGraphPayload>({
    method: 'GET',
    url: `${baseUrl}/knowledgebases/${encodeURIComponent(kbSlug)}/graph`,
    bearerToken: requireBearerToken(userToken, 'Account token'),
  });
}

export async function getInternalKnowledgebaseGraph(
  baseUrl: string,
  kbSlug: string,
  serviceToken: string,
): Promise<JsonApiResponse<StructuredGraphPayload>> {
  return await apiJsonRequest<StructuredGraphPayload>({
    method: 'GET',
    url: `${baseUrl}/internal/knowledgebases/${encodeURIComponent(kbSlug)}/graph`,
    bearerToken: requireBearerToken(serviceToken, 'Hocuspocus service token'),
  });
}


export async function postInternalKnowledgebaseDelta(
  baseUrl: string,
  kbSlug: string,
  serviceToken: string,
  payload: {
    format_version: 1;
    kb_id: string;
    data_epoch: string;
    sequence: number;
    batch_id: string;
    concepts: StructuredGraphPayload['concepts'];
    arrows: StructuredGraphPayload['arrows'];
    wikis: Array<{ concept_uuid: string; wiki_content: string }>;
  },
): Promise<JsonApiResponse<{ checkpoint: NonNullable<StructuredGraphPayload['checkpoint']> }>> {
  return await apiJsonRequest<{ checkpoint: NonNullable<StructuredGraphPayload['checkpoint']> }>({
    method: 'POST',
    url: `${baseUrl}/internal/knowledgebases/${encodeURIComponent(kbSlug)}/delta`,
    bearerToken: requireBearerToken(serviceToken, 'Hocuspocus service token'),
    payload,
  });
}

export const LOCAL_E2E_HOCUSPOCUS_SERVICE_TOKEN = 'dev-hocuspocus-service-token';

export function resolveHocuspocusServiceToken(): string {
  const configuredToken = process.env.HOCUSPOCUS_SERVICE_TOKEN?.trim();
  if (configuredToken) {
    return configuredToken;
  }
  if (!process.env.CI) {
    return LOCAL_E2E_HOCUSPOCUS_SERVICE_TOKEN;
  }
  throw new Error('HOCUSPOCUS_SERVICE_TOKEN is required for service-authenticated E2E requests');
}

export type AcceptanceReceipt = {
  status: 'ok';
  kb_id: string;
  data_epoch: string;
  accepted_sequence: number;
  applied_sequence: number;
  batch_id: string | null;
  accepted_at: string | null;
};

export type FlushResponsePayload = AcceptanceReceipt & {
  entities: number;
  arrows: number;
  wikis: number;
};

export type FlushKnowledgebaseResponse = JsonApiResponse<FlushResponsePayload>;

export async function acceptKnowledgebaseDocument(page: Page, kbSlug: string): Promise<AcceptanceReceipt> {
  return await page.evaluate((slug) => {
    const provider = window.yjsProvider;
    const generation = window.yjsStartup?.roomGeneration;
    if (!provider || provider.configuration.name !== `kb-${slug}` || !generation) {
      throw new Error('Cannot accept without the current authenticated collaboration document');
    }
    const { promise, resolve, reject } = Promise.withResolvers<AcceptanceReceipt>();
    const requestId = crypto.randomUUID();
    const timeout = setTimeout(() => {
      provider.off('stateless', receive);
      reject(new Error('Journal acceptance timed out'));
    }, 15_000);
    function receive({ payload }: { payload: string }) {
      let receipt;
      try { receipt = JSON.parse(payload); } catch { return; }
      if (receipt.type !== 'acceptance' || receipt.request_id !== requestId
        || receipt.room_generation !== generation) return;
      clearTimeout(timeout);
      provider.off('stateless', receive);
      if (receipt.status !== 'ok') reject(new Error(receipt.errorCode));
      else resolve(receipt);
    }
    provider.on('stateless', receive);
    provider.flushPendingUpdates();
    provider.sendStateless(JSON.stringify({
      type: 'accept', request_id: requestId, room_generation: generation,
    }));
    return promise;
  }, kbSlug);
}

export async function flushKnowledgebaseDocument(
  page: Page,
  controlUrl: string,
  kbSlug: string,
  serviceToken: string,
  options: { waitForLabel?: string } = {},
): Promise<FlushKnowledgebaseResponse> {
  if (options.waitForLabel) {
    await page.waitForFunction((label) => (
      [...(window.ydoc?.getMap('entities').values() ?? [])]
        .some((value) => window.graphRecords.readGraphRecord(value)?.label === label)
    ), options.waitForLabel);
  }
  const receipt = await acceptKnowledgebaseDocument(page, kbSlug);
  const response = await apiJsonRequest<FlushResponsePayload>({
    method: 'POST',
    url: new URL(`/flush/${encodeURIComponent(`kb-${kbSlug}`)}`, controlUrl).toString(),
    bearerToken: requireBearerToken(serviceToken, 'Hocuspocus service token'),
    payload: { checkpoint: {
      kb_id: receipt.kb_id, data_epoch: receipt.data_epoch, accepted_sequence: receipt.accepted_sequence,
    } },
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Collaboration flush failed for ${kbSlug}: HTTP ${response.status}`);
  }
  if (response.json.kb_id !== receipt.kb_id || response.json.data_epoch !== receipt.data_epoch
    || response.json.applied_sequence < receipt.accepted_sequence) {
    throw new Error(`TypeDB did not apply accepted sequence ${receipt.accepted_sequence} for ${kbSlug}`);
  }
  return response;
}

export async function apiGetConceptTypes<T = unknown>(
  baseUrl: string,
  schemaName: string = SEED_SCHEMA_NAME,
): Promise<JsonApiResponse<T>> {
  // The schema endpoint is multi-schema aware: `schema_name` is a required
  // query parameter. Default to the seeded schema (SEED_SCHEMA_NAME) used
  // elsewhere in the suite so the schema-agnostic feature scenario resolves a
  // real schema.
  return await apiGetJson<T>(
    `${baseUrl}/schema/concept-types?schema_name=${encodeURIComponent(schemaName)}`,
  );
}

/** The graph TypeDB holds for the knowledgebase (internal service read), not the live Hocuspocus room. */
export async function readBackendGraph(kbSlug: string): Promise<StructuredGraphPayload> {
  const response = await getInternalKnowledgebaseGraph(
    process.env.BACKEND_URL || 'http://localhost:8000',
    kbSlug,
    resolveHocuspocusServiceToken(),
  );
  expect(response.status, `Internal graph read for ${kbSlug}`).toBe(200);
  return response.json;
}

export type ChangesFeed<Entry> = { kb_id: string; revision: number; items: Entry[]; next_cursor: string | null };

/** The retained Changes feed, read with an account token; fails unless it belongs to the session's knowledgebase. */
export async function getChangesFeed<Entry>(
  session: { page: Page; kbSlug: string; kbId: string; userToken: string },
  backendUrl: string,
): Promise<ChangesFeed<Entry>> {
  const response = await session.page.request.get(`${backendUrl}/knowledgebases/${encodeURIComponent(session.kbSlug)}/changes`, {
    headers: { Authorization: `Bearer ${session.userToken}` }, timeout: 15_000,
  });
  expect(response.status(), 'Authorized retained history read').toBe(200);
  const feed: ChangesFeed<Entry> = await response.json();
  expect(feed.kb_id).toBe(session.kbId);
  expect(Array.isArray(feed.items)).toBe(true);
  return feed;
}
