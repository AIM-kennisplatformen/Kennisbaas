import { afterEach, describe, expect, it, vi } from 'vitest';

const RECEIPT = { kb_id: 'kb-1', data_epoch: 'epoch-1', accepted_sequence: 7, room_generation: 'gen-1' };

function stubDownloadDom() {
  const link = { click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: vi.fn(() => link), body: { append: vi.fn() } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return link;
}

// The request goes to the configured backend origin; return what it asked for there.
async function requestedTarget(call) {
  const { BACKEND_URL } = await import('../../src/utils/apiClient');
  const url = new URL(call[0]);
  expect(url.origin).toBe(new URL(BACKEND_URL).origin);
  return `${url.pathname}${url.search}`;
}

function yamlResponse(headers = {}) {
  return new Response('format: kennisbaas.kb\n', {
    status: 200,
    headers: { 'Content-Type': 'application/yaml', ...headers },
  });
}

function problem(status, detail, headers = {}) {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function load(fetchMock) {
  vi.stubGlobal('fetch', fetchMock);
  return import('../../src/utils/kbTransferApi');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('knowledgebase export download', () => {
  it('sends only the whitelisted request and returns sanitized warning counts', async () => {
    const link = stubDownloadDom();
    const fetchMock = vi.fn().mockResolvedValue(yamlResponse({
      'Content-Disposition': 'attachment; filename="music-selection.kb.yaml"',
      'X-KB-Export-Warnings': JSON.stringify([
        { code: 'wiki_link_unresolved', count: 2 },
        { code: '<script>', count: 1 },
        { code: 'ok_code', count: -3 },
      ]),
    }));
    const { downloadKnowledgebase } = await load(fetchMock);

    const warnings = await downloadKnowledgebase('kb/1', {
      scope: 'selection',
      teamId: 'team-1',
      conceptIds: ['c1', 'c2'],
      receipt: { ...RECEIPT, applied_sequence: 9, extra: 'x' },
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(await requestedTarget(fetchMock.mock.calls[0])).toBe('/registry/knowledgebases/kb%2F1/exports');
    expect(JSON.parse(init.body)).toEqual({
      scope: 'selection', team_id: 'team-1', concept_ids: ['c1', 'c2'], receipt: RECEIPT,
    });
    expect(warnings).toEqual([{ code: 'wiki_link_unresolved', count: 2 }]);
    expect(link.download).toBe('music-selection.kb.yaml');
    expect(link.click).toHaveBeenCalledTimes(1);
  });

  it('never trusts a server filename that is not a plain .kb.yaml name', async () => {
    const link = stubDownloadDom();
    const fetchMock = vi.fn().mockResolvedValue(yamlResponse({
      'Content-Disposition': 'attachment; filename="../../etc/passwd"',
    }));
    const { downloadKnowledgebase } = await load(fetchMock);

    await downloadKnowledgebase('kb-1', { scope: 'schema' });

    expect(link.download).toBe('knowledgebase-schema.kb.yaml');
  });

  it('does not click when the caller aborted while the file was arriving', async () => {
    const link = stubDownloadDom();
    const controller = new AbortController();
    const fetchMock = vi.fn().mockImplementation(async () => {
      controller.abort();
      return yamlResponse();
    });
    const { downloadKnowledgebase } = await load(fetchMock);

    await expect(downloadKnowledgebase('kb-1', { scope: 'schema', signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(link.click).not.toHaveBeenCalled();
  });

  it('refuses a 200 that is not YAML instead of saving it as a knowledgebase file', async () => {
    const link = stubDownloadDom();
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html></html>', {
      status: 200, headers: { 'Content-Type': 'text/html' },
    }));
    const { downloadKnowledgebase } = await load(fetchMock);

    await expect(downloadKnowledgebase('kb-1', { scope: 'full' })).rejects.toMatchObject({ status: 200 });
    expect(link.click).not.toHaveBeenCalled();
  });

  it('makes exactly one request when the service is unavailable', async () => {
    stubDownloadDom();
    const fetchMock = vi.fn().mockResolvedValue(problem(503, 'Import and export services are temporarily unavailable.'));
    const { downloadKnowledgebase } = await load(fetchMock);

    await expect(downloadKnowledgebase('kb-1', { scope: 'full' })).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown scope before any request', async () => {
    const fetchMock = vi.fn();
    const { downloadKnowledgebase } = await load(fetchMock);

    await expect(downloadKnowledgebase('kb-1', { scope: 'everything' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('import requests', () => {
  it('uploads the raw file to the canvas preview with the active team and a fixed content type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ preview_id: 'p1' }), { status: 200 }));
    const { previewCanvasImport } = await load(fetchMock);
    const file = new File(['format: kennisbaas.kb'], 'x.html', { type: 'text/html' });

    const preview = await previewCanvasImport('kb-1', file, { teamId: 'team 1' });

    const [, init] = fetchMock.mock.calls[0];
    expect(await requestedTarget(fetchMock.mock.calls[0])).toBe('/registry/knowledgebases/kb-1/import-previews?team_id=team+1');
    expect(init.body).toBe(file);
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/yaml');
    expect(preview).toEqual({ preview_id: 'p1' });
  });

  it('resolves a recheck without a body and surfaces a changed destination code', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(problem(409, { errorCode: 'IMPORT_DESTINATION_CHANGED', message: 'changed' }));
    const { recheckCanvasImport } = await load(fetchMock);

    await expect(recheckCanvasImport('kb-1', 'p1')).resolves.toBeUndefined();
    await expect(recheckCanvasImport('kb-1', 'p1')).rejects.toMatchObject({
      status: 409, code: 'IMPORT_DESTINATION_CHANGED',
    });
    expect(await requestedTarget(fetchMock.mock.calls[0])).toBe('/registry/knowledgebases/kb-1/import-previews/p1/recheck');
  });

  it('polls the hardcoded status route and ignores a server-supplied status_url', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        operation_id: 'op/1', status: 'queued', status_url: 'https://evil.example/steal',
      }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ operation_id: 'op/1', status: 'ready' }), { status: 200 }));
    const { confirmKnowledgebaseImport, getKnowledgebaseImportStatus } = await load(fetchMock);

    const confirmed = await confirmKnowledgebaseImport('p1');
    await getKnowledgebaseImportStatus(confirmed.operation_id);

    expect(confirmed).toEqual({ operation_id: 'op/1', status: 'queued' });
    expect(await requestedTarget(fetchMock.mock.calls[1])).toBe('/registry/knowledgebases/import-operations/op%2F1');
  });

  it('sends the creation name and mode as query parameters, never in the file body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ preview_id: 'p1' }), { status: 200 }));
    const { previewKnowledgebaseImport } = await load(fetchMock);
    const file = new File(['x'], 'x.kb.yaml');

    await previewKnowledgebaseImport(file, { name: 'Field & Co', mode: 'schema_only' });

    expect(await requestedTarget(fetchMock.mock.calls[0])).toBe('/registry/knowledgebases/import-previews?name=Field+%26+Co&mode=schema_only');
  });

  it('rejects an oversize file locally without uploading it', async () => {
    const fetchMock = vi.fn();
    const { previewCanvasImport } = await load(fetchMock);
    const huge = { size: 16 * 1024 * 1024 + 1 };

    await expect(previewCanvasImport('kb-1', huge, {})).rejects.toMatchObject({ status: 413 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('transfer problems', () => {
  it('bounds issue count and text and keeps the path and source location', async () => {
    const issues = Array.from({ length: 40 }, (_, index) => ({
      code: 'unknown_field', path: `/graph/concepts/${index}`, line: index + 1, column: 3, message: 'x'.repeat(2000),
    }));
    const fetchMock = vi.fn().mockResolvedValue(problem(422, { issues, truncated: true }));
    const { previewCanvasImport, formatTransferIssues } = await load(fetchMock);

    const error = await previewCanvasImport('kb-1', new File(['x'], 'a.kb.yaml'), {}).catch((caught) => caught);
    const lines = formatTransferIssues(error);

    expect(error.status).toBe(422);
    expect(lines.length).toBeLessThanOrEqual(11);
    expect(lines[0]).toContain('/graph/concepts/0');
    expect(lines[0]).toContain('line 1');
    expect(lines.every((line) => line.length <= 400)).toBe(true);
  });

  it('formats framework validation problems from their location', async () => {
    const fetchMock = vi.fn().mockResolvedValue(problem(422, [{ type: 'missing', loc: ['query', 'mode'], msg: 'Field required' }]));
    const { previewKnowledgebaseImport, formatTransferIssues } = await load(fetchMock);

    const error = await previewKnowledgebaseImport(new File(['x'], 'a.kb.yaml'), { name: 'n', mode: 'schema_only' })
      .catch((caught) => caught);

    expect(formatTransferIssues(error).join(' ')).toContain('query/mode');
  });

  it('does not leak raw text from a non-JSON failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Traceback: secret-token', { status: 500 }));
    const { recheckCanvasImport, formatTransferIssues } = await load(fetchMock);

    const error = await recheckCanvasImport('kb-1', 'p1').catch((caught) => caught);

    expect(formatTransferIssues(error).join(' ')).not.toContain('secret-token');
  });
});
