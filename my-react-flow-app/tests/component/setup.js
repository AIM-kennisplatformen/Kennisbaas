import { afterAll, afterEach, beforeAll } from 'vitest';
import { setupWorker } from 'msw/browser';

export const mswWorker = setupWorker();

beforeAll(async () => {
  await mswWorker.start({ onUnhandledRequest: 'error', quiet: true });
});

afterEach(() => {
  mswWorker.resetHandlers();
});

afterAll(() => {
  mswWorker.stop();
});
