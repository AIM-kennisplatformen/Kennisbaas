import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { PublishedReader } from './PublishedReader';
import './published.css';

function readConfig() {
  try {
    return JSON.parse(document.getElementById('published-config')?.textContent ?? '');
  } catch {
    return null;
  }
}

/** Once the reader shows the site or its absence, the server-rendered fallback must not linger. */
function hideFallback(status) {
  if (status === 'ready' || status === 'unavailable') {
    document.getElementById('published-fallback')?.setAttribute('hidden', '');
  }
}

const config = readConfig();
const container = document.getElementById('published-root');
// Without a config the server-rendered page stays as it is.
if (config && container) {
  createRoot(container).render(
    <StrictMode>
      <PublishedReader config={config} onStatusChange={hideFallback} />
    </StrictMode>,
  );
}
