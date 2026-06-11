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

export async function apiGetJson<T>(url: string): Promise<JsonApiResponse<T>> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(url, {
      headers: {
        Accept: 'application/json',
      },
    });
    const body = Buffer.from(await response.body());
    return {
      status: response.status(),
      headers: response.headers(),
      body,
      json: JSON.parse(body.toString('utf-8')) as T,
    };
  } finally {
    await request.dispose();
  }
}

export async function apiPostJson<TRequest, TResponse>(url: string, payload: TRequest): Promise<JsonApiResponse<TResponse>> {
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.post(url, {
      data: payload,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
    const body = Buffer.from(await response.body());
    return {
      status: response.status(),
      headers: response.headers(),
      body,
      json: JSON.parse(body.toString('utf-8')) as TResponse,
    };
  } finally {
    await request.dispose();
  }
}

export async function apiGetStructuredGraph(baseUrl: string, teamSlug: string): Promise<JsonApiResponse<StructuredGraphPayload>> {
  return await apiGetJson<StructuredGraphPayload>(
    `${baseUrl}/teams/${encodeURIComponent(teamSlug)}/graph`
  );
}

export async function apiPostStructuredGraph(
  baseUrl: string,
  teamSlug: string,
  payload: StructuredGraphPayload,
): Promise<JsonApiResponse<StructuredGraphPayload>> {
  return await apiPostJson<StructuredGraphPayload, StructuredGraphPayload>(
    `${baseUrl}/teams/${encodeURIComponent(teamSlug)}/graph`,
    payload,
  );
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
