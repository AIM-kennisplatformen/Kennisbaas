/**
 * Load wiki markdown content for a given node
 * @param {Object} node - The node object with id and title
 * @returns {Promise<string>} - The markdown content
 */
export async function loadWikiContent(node) {
  if (!node || !node.id) {
    return '';
  }

  try {
    // Extract the title from the node data label
    // Format: "emoji title\n(year)" or "emoji title"
    let title = node.data?.label || '';
    
    // Remove emoji and extra whitespace
    title = title.replace(/^[^\w\s]+\s*/, '').trim();
    
    // Remove year in parentheses if present
    title = title.replace(/\s*\([^)]*\)$/, '').trim();
    
    // Construct the filename: "{id} - {title}.md"
    const filename = `${node.id} - ${title}.md`;
    
    // Path to wiki files (relative to the public folder or using import)
    const wikiPath = `/knowledge-graph/wiki/${encodeURIComponent(filename)}`;
    
    console.log(`[Wiki Loader] Loading: ${wikiPath}`);
    
    const response = await fetch(wikiPath);
    
    if (!response.ok) {
      console.error(`[Wiki Loader] Failed to load ${wikiPath}: ${response.status}`);
      return `# ${title}\n\n*Wiki page not found*`;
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