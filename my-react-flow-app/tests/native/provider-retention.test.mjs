import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Exercise the real hook, provider and document. Only transport I/O is replaced;
// this contract owns callback reachability, not authentication or synchronization.
const html = `<!doctype html><div id="root"></div><script type="module">
import React from 'react';
import { createRoot } from 'react-dom/client';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { useYjsProvider } from '/src/hooks/useYjsProvider.js';
HocuspocusProvider.prototype.connect = function () {
  this.configuration.onConnect();
  this.configuration.onSynced({ state: true });
  return Promise.resolve();
};
const root = createRoot(document.getElementById('root'));
function Probe({ token, teamSlug = 'retention' }) {
  window.latest = useYjsProvider({ teamSlug, token });
  return null;
}
window.mountContext = context => root.render(React.createElement(Probe, context));
window.references = [];
</script>`;

function token(identity) {
  return `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: identity })).toString('base64url')}.signature`;
}

test('the current hook does not retain retired providers or documents across token and knowledgebase replacements', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'provider-retention-'));
  const vite = await createServer({
    configFile: false,
    cacheDir,
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', '@hocuspocus/provider', 'yjs'] },
    server: { middlewareMode: true, hmr: false },
    plugins: [{
      name: 'provider-retention-contract',
      configureServer(server) {
        server.middlewares.use('/__retention-test.html', async (_request, response) => {
          response.setHeader('Content-Type', 'text/html');
          response.end(await server.transformIndexHtml('/__retention-test.html', html));
        });
      },
    }],
  });
  const http = createHttpServer(vite.middlewares);
  let browser;
  try {
    await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.route('**/startup-status/**', route => route.fulfill({
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'Authorization',
        'access-control-allow-methods': 'GET, OPTIONS',
      },
      body: JSON.stringify({ room_generation: 'same-generation', loadState: 'existing', graph_record_format: 2, activity_capture_format: 1 }),
    }));
    const address = http.address();
    await page.goto(`http://127.0.0.1:${address.port}/__retention-test.html`);
    await page.waitForFunction(() => typeof window.mountContext === 'function');
    await page.evaluate(() => { window.documents = []; });
    for (let replacement = 0; replacement <= 12; replacement += 1) {
      const nextToken = token(`identity-${replacement}`);
      await page.evaluate(value => window.mountContext({ token: value }), nextToken);
      await page.waitForFunction(value => window.latest?.isSynced
        && window.latest.provider.configuration.token === value, nextToken);
      await page.evaluate(() => {
        window.references.push({
          provider: new WeakRef(window.latest.provider),
          awareness: new WeakRef(window.latest.provider.awareness),
        });
        window.documents.push(new WeakRef(window.latest.ydoc));
      });
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const retained = await page.evaluate(() => ({
      providers: window.references.filter(value => value.provider.deref()).length,
      awareness: window.references.filter(value => value.awareness.deref()).length,
      documents: new Set(window.documents.map(value => value.deref()).filter(Boolean)).size,
      ready: window.latest.isSynced,
    }));
    assert.deepEqual(retained, { providers: 1, awareness: 1, documents: 1, ready: true });
    await page.evaluate(() => { window.documents = [new WeakRef(window.latest.ydoc)]; });
    for (let replacement = 0; replacement < 12; replacement += 1) {
      const teamSlug = `knowledgebase-${replacement}`;
      await page.evaluate(context => window.mountContext(context), { token: token('identity-12'), teamSlug });
      await page.waitForFunction(room => window.latest?.isSynced
        && window.latest.provider.configuration.name === room, `kb-${teamSlug}`);
      await page.evaluate(() => {
        window.documents.push(new WeakRef(window.latest.ydoc));
        window.references.push({
          provider: new WeakRef(window.latest.provider),
          awareness: new WeakRef(window.latest.provider.awareness),
        });
      });
    }
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    const retainedAfterKnowledgebaseChanges = await page.evaluate(() => ({
      documents: window.documents.filter(value => value.deref()).length,
      providers: window.references.filter(value => value.provider.deref()).length,
      awareness: window.references.filter(value => value.awareness.deref()).length,
    }));
    assert.deepEqual(retainedAfterKnowledgebaseChanges, { documents: 1, providers: 1, awareness: 1 });
    await cdp.detach();
  } finally {
    await browser?.close();
    await new Promise((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    await vite.close();
    await rm(cacheDir, { recursive: true, force: true });
  }
});
