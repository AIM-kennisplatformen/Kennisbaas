import { request as playwrightRequest } from '@playwright/test';

export type ApiResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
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
