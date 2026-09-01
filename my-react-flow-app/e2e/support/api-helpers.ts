import { request as playwrightRequest } from '@playwright/test';

import { SEED_SCHEMA_NAME } from './seed-data';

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
    const headers: Record<string, string> = { Accept: 'application/json' };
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

export async function postInternalKnowledgebaseGraph(
  baseUrl: string,
  kbSlug: string,
  serviceToken: string,
  payload: StructuredGraphPayload,
): Promise<JsonApiResponse<StructuredGraphPayload>> {
  return await apiJsonRequest<StructuredGraphPayload>({
    method: 'POST',
    url: `${baseUrl}/internal/knowledgebases/${encodeURIComponent(kbSlug)}/graph`,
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

export async function flushKnowledgebaseDocument(
  controlUrl: string,
  kbSlug: string,
  serviceToken: string,
  options: { waitForLabel?: string } = {},
): Promise<JsonApiResponse<{ status: string; entities: number; arrows: number; entityIds: number }>> {
  const documentName = `kb-${kbSlug}`;
  const url = new URL(`/flush/${encodeURIComponent(documentName)}`, controlUrl);
  if (options.waitForLabel) {
    url.searchParams.set('waitFor', options.waitForLabel);
  }

  requireBearerToken(serviceToken, 'Hocuspocus service token');
  const retryDelaysMs = [250, 500];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await apiJsonRequest<{ status: string; entities: number; arrows: number; entityIds: number }>({
      method: 'POST',
      url: url.toString(),
      bearerToken: serviceToken,
    });
    if (response.status >= 200 && response.status < 300) {
      return response;
    }

    const responseText = response.body.toString('utf-8');
    const isIsolationConflict = response.status === 500
      && (responseText.includes('[STC2]') || responseText.includes('concurrent commit requires'));
    if (!isIsolationConflict || attempt === 2) {
      throw new Error(
        `Flush failed for ${documentName} with HTTP ${response.status}: ${responseText}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
  }

  throw new Error(`Flush failed for ${documentName}`);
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
