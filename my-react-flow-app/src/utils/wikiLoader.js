/**
 * Load wiki markdown content for a given concept from the backend API.
 *
 * This replaces the previous file-based approach that fetched static .md files
 * from the Vite dev server. Wiki content is now stored as a `wiki_content`
 * attribute on Concept entities in TypeDB.
 *
 * @param {string} conceptUuid - The concept_uuid to fetch wiki content for
 * @param {string} teamSlug - The team slug for the API URL
 * @returns {Promise<string>} - The markdown content (empty string if not found)
 */
export async function loadWikiContent(conceptUuid, teamSlug) {
  if (!conceptUuid || !teamSlug) {
    return '';
  }

  const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:8000';
  const isKnowledgebase = typeof teamSlug === 'string' && teamSlug.startsWith('kb:');
  const slug = isKnowledgebase ? teamSlug.slice(3) : teamSlug;
  const url = isKnowledgebase
    ? `${backendUrl}/knowledgebases/${encodeURIComponent(slug)}/concepts/${encodeURIComponent(conceptUuid)}/wiki`
    : `${backendUrl}/teams/${encodeURIComponent(slug)}/concepts/${encodeURIComponent(conceptUuid)}/wiki`;
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('kg.auth.userToken') : null;

  try {
    console.log(`[Wiki Loader] Fetching wiki from API: ${url}`);
    const response = await fetch(url, {
      headers: isKnowledgebase && token ? { Authorization: `Bearer ${token}` } : {},
    });

    if (!response.ok) {
      if (response.status === 404) {
        console.log(`[Wiki Loader] No wiki content found for concept ${conceptUuid}`);
        return '';
      }
      console.error(`[Wiki Loader] Failed to fetch wiki: ${response.status}`);
      return '';
    }

    const data = await response.json();
    const content = data?.wiki_content ?? '';
    console.log(`[Wiki Loader] Loaded wiki for ${conceptUuid}: ${content.length} chars`);
    return content;
  } catch (error) {
    console.error('[Wiki Loader] Error fetching wiki content:', error);
    return '';
  }
}

/**
 * Get node title from node data
 * @param {Object} node - The node object
 * @returns {string} - The clean title
 */
export function getNodeTitle(node) {
  if (typeof node?.label === 'string' && node.label.trim().length > 0) {
    return node.label.trim();
  }

  if (!node?.data?.label) {
    return 'Unknown';
  }

  return node.data.label.trim();
}
