import { afterAll, afterEach, beforeAll } from 'vitest';
import { isCommonAssetRequest } from 'msw';
import { mswWorker } from './msw-worker';
import '@/index.css';

const unexpectedRequests = [];

beforeAll(async () => {
  await mswWorker.start({
    quiet: true,
    onUnhandledRequest(request) {
      if (isCommonAssetRequest(request)) return;
      // Keep bodies, credentials, paths and query values out of failure diagnostics.
      const diagnostic = `${request.method} ${new URL(request.url).origin}`;
      unexpectedRequests.push(diagnostic);
      throw new Error(`Missing component request handler: ${diagnostic}`);
    },
  });
});

afterEach(() => {
  mswWorker.resetHandlers();
  const requests = unexpectedRequests.splice(0);
  if (requests.length) throw new Error(`Unexpected component requests: ${requests.join(', ')}`);
});

afterAll(() => {
  mswWorker.stop();
});
