/**
 * Load wiki markdown content for a given node
 * @param {Object} node - The node object with concept_uuid/label or React Flow id/data.label
 * @returns {Promise<string>} - The markdown content
 */
export async function loadWikiContent(node) {
  const nodeId = node?.concept_uuid ?? node?.id ?? null;
  if (!node || !nodeId) {
    return '';
  }

  try {
    // Extract the title from the node data label
    // Format: "emoji title\n(year)" or "emoji title"
    let title = node.label || node.data?.label || '';
    
    // Remove emoji and extra whitespace
    title = title.replace(/^[^\w\s]+\s*/, '').trim();
    
    // Remove year in parentheses if present
    title = title.replace(/\s*\([^)]*\)$/, '').trim();
    
    // Construct the filename: "{id} - {title}.md"
    const filename = `${nodeId} - ${title}.md`;
    
    // Path to wiki files (relative to the public folder or using import)
    const wikiPath = `/knowledge-graph/wiki/${encodeURIComponent(filename)}`;
    
    console.log(`[Wiki Loader] Loading: ${wikiPath}`);
    
    const response = await fetch(wikiPath);
    
    if (!response.ok) {
      console.error(`[Wiki Loader] Failed to load ${wikiPath}: ${response.status}`);
      return `# ${title}\n\n*Wiki page not found*`;
    }

    // Guard against SPA fallback: if the server returned HTML instead of
    // markdown (e.g. Vite serving index.html for unmatched routes), treat
    // it as "not found" rather than rendering raw HTML in the editor.
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      console.warn(`[Wiki Loader] Got HTML response for ${wikiPath} (SPA fallback?) — treating as not found`);
      return '';
    }

    let content = await response.text();
    console.log(`[Wiki Loader] Successfully loaded wiki for: ${title}`);
    
    // Remove the first heading if it matches the title
    // Look for lines like "# Title" at the start
    const lines = content.split('\n');
    if (lines.length > 0 && lines[0].startsWith('# ')) {
      // Remove the first heading line and any empty lines after it
      let startIndex = 1;
      while (startIndex < lines.length && lines[startIndex].trim() === '') {
        startIndex++;
      }
      content = lines.slice(startIndex).join('\n');
    }
    
    return content;
  } catch (error) {
    console.error('[Wiki Loader] Error loading wiki content:', error);
    return `# Error\n\n*Failed to load wiki content*`;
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
  
  let title = node.data.label;
  
  // Remove emoji
  title = title.replace(/^[^\w\s]+\s*/, '').trim();
  
  // Remove year in parentheses
  title = title.replace(/\s*\([^)]*\)$/, '').trim();
  
  return title;
}
