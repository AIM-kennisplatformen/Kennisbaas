import * as Y from 'yjs';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

function getTeamSlug(documentName) {
  if (!documentName) return 'default';
  return documentName.replace(/^team-/, '') || 'default';
}

export async function fetchYdoc(teamSlug) {
  const response = await fetch(`${BACKEND_URL}/teams/${teamSlug}/ydoc`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to load Y.Doc: ${response.status} ${response.statusText}`);
  }
  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function storeYdoc(teamSlug, update) {
  const response = await fetch(`${BACKEND_URL}/teams/${teamSlug}/ydoc`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: Buffer.from(update),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Failed to store Y.Doc: ${response.status} ${response.statusText} ${text}`);
  }
}

export function createPersistenceExtension() {
  return {
    onLoadDocument: async ({ documentName, document }) => {
      const teamSlug = getTeamSlug(documentName);
      try {
        const update = await fetchYdoc(teamSlug);
        if (update) {
          Y.applyUpdate(document, update);
          console.log(`[persistence] Loaded ${update.byteLength} bytes for team ${teamSlug}`);
        }
      } catch (error) {
        // Log but do NOT throw — throwing here crashes the connection.
        // The document will start empty and seed data will populate it.
        console.warn(`[persistence] Failed to load Y.Doc for ${teamSlug}: ${error.message}`);
      }

      return document;
    },

    onStoreDocument: async ({ documentName, document }) => {
      const teamSlug = getTeamSlug(documentName);
      try {
        const update = Y.encodeStateAsUpdate(document);
        await storeYdoc(teamSlug, update);
        console.log(`[persistence] Stored ${update.byteLength} bytes for team ${teamSlug}`);
      } catch (error) {
        // Log but do NOT throw — throwing here could prevent the debouncer
        // from scheduling future saves.
        console.error(`[persistence] Failed to store Y.Doc for ${teamSlug}: ${error.message}`);
      }
    },
  };
}
