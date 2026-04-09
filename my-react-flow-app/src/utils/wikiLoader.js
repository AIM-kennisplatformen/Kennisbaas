/**
 * Load wiki markdown content for a given entity.
 * Primary lookup by entity ID, fallback to title-based filename.
 */
export async function loadWikiContent(entity) {
  if (!entity || !entity.id) return '';

  const id = typeof entity.id === 'string' ? entity.id : String(entity.id);
  const title = entity.title || entity.data?.title || extractTitleFromLabel(entity.data?.label);

  if (!title) return '';

  const filename = `${id} - ${title}.md`;
  const wikiPath = `/knowledge-graph/wiki/${encodeURIComponent(filename)}`;

  try {
    let response = await fetch(wikiPath);

    if (!response.ok || (response.headers.get('content-type') || '').includes('html')) {
      return `*No wiki page yet. Double-click the node title to rename, or start editing the wiki here.*`;
    }

    let content = await response.text();

    if (content.trim().startsWith('<!') || content.trim().startsWith('<html')) {
      return `*No wiki page yet. Double-click the node title to rename, or start editing the wiki here.*`;
    }

    const lines = content.split('\n');
    if (lines.length > 0 && lines[0].startsWith('# ')) {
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

function extractTitleFromLabel(label) {
  if (!label) return '';
  let title = label;
  title = title.replace(/^[^\w\s]+\s*/, '').trim();
  title = title.replace(/\s*\([^)]*\)$/, '').trim();
  return title;
}

/**
 * Get clean title from a React Flow node or an entity object.
 */
export function getNodeTitle(nodeOrEntity) {
  if (nodeOrEntity?.title) return nodeOrEntity.title;
  if (nodeOrEntity?.data?.title) return nodeOrEntity.data.title;
  if (nodeOrEntity?.data?.label) return extractTitleFromLabel(nodeOrEntity.data.label);
  return 'Unknown';
}
