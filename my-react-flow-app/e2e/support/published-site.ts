import { request as playwrightRequest } from '@playwright/test';

import { redactCredentials, redactDiagnosticUrl } from './logging';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';
export const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

// A public slug never changes once allocated, and a knowledgebase id is never reused.
const publicSlugsByKbId = new Map<string, string>();

/**
 * The public slug of a knowledgebase, read from the caller's own knowledgebase list
 * (`GET /registry/knowledgebases`). Never assume it equals the editor slug.
 */
export async function readPublicSlug(kbId: string, token: string): Promise<string> {
  const cached = publicSlugsByKbId.get(kbId);
  if (cached) return cached;
  if (!token.trim()) throw new Error('An account token is required to read a public slug.');
  const url = `${BACKEND_URL}/registry/knowledgebases`;
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.get(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, Connection: 'close' },
    });
    if (!response.ok()) {
      throw new Error(`${response.status()} ${redactCredentials(await response.text())}`);
    }
    const knowledgebases = (await response.json()) as Array<{ kb_id: string; public_slug: string | null }>;
    const match = knowledgebases.find((candidate) => candidate.kb_id === kbId);
    if (!match?.public_slug) throw new Error(`The knowledgebase list has no public slug for ${kbId}.`);
    publicSlugsByKbId.set(kbId, match.public_slug);
    return match.public_slug;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactCredentials(`GET ${redactDiagnosticUrl(url)} failed: ${message}`));
  } finally {
    await request.dispose();
  }
}

/** Editor path: `/<public-slug>/editor`, or `/<public-slug>/editor/concepts/<uuid>`. */
export function editorPath(publicSlug: string, conceptUuid?: string): string {
  const root = `/${encodeURIComponent(publicSlug)}/editor`;
  return conceptUuid === undefined ? root : `${root}/concepts/${encodeURIComponent(conceptUuid)}`;
}

/** Published homepage: `${FRONTEND_URL}/<public-slug>`, on the editor's origin. */
export function publishedSiteUrl(publicSlug: string): string {
  return new URL(`/${encodeURIComponent(publicSlug)}`, FRONTEND_URL).href;
}

/** Published concept page: `${FRONTEND_URL}/<public-slug>/concepts/<uuid>`. */
export function publishedConceptUrl(publicSlug: string, conceptUuid: string): string {
  return new URL(`/${encodeURIComponent(publicSlug)}/concepts/${encodeURIComponent(conceptUuid)}`, FRONTEND_URL).href;
}

/** The editor API's `PublicationStatus` (plans/published-site-contracts.md). */
export interface PublicationStatus {
  kb_id: string;
  public_slug: string;
  public_url: string;
  state: 'unpublished' | 'published';
  can_publish: boolean;
  can_take_down: boolean;
  requires_confirmation: boolean;
  last_published_at: string | null;
  last_published_by: string | null;
  has_unpublished_changes: boolean | null;
}

/** Admin takedown, the same call the editor's Take down button makes. */
export async function takeDownPublication(kbId: string, adminToken: string): Promise<PublicationStatus> {
  if (!adminToken.trim()) throw new Error('An account token is required for the publication API.');
  const url = `${BACKEND_URL}/registry/knowledgebases/${encodeURIComponent(kbId)}/publication`;
  const request = await playwrightRequest.newContext();
  try {
    const response = await request.delete(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${adminToken}`, Connection: 'close' },
    });
    if (!response.ok()) {
      throw new Error(`${response.status()} ${redactCredentials(await response.text())}`);
    }
    return (await response.json()) as PublicationStatus;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactCredentials(`DELETE ${redactDiagnosticUrl(url)} failed: ${message}`));
  } finally {
    await request.dispose();
  }
}
