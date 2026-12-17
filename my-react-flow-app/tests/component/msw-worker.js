import { http, HttpResponse } from 'msw';
import { setupWorker } from 'msw/browser';

export const mswWorker = setupWorker(http.get('/help-media/index.json', () => HttpResponse.json({})));
