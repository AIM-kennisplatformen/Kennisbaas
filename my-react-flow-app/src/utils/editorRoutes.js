/**
 * The editor's browser path for a knowledge base: `/<public-slug>/editor`, or
 * `/<public-slug>/editor/concepts/<uuid>` when a concept is given.
 * @param {string} publicSlug
 * @param {string | null | undefined} [conceptUuid]
 * @returns {string}
 */
export function editorPath(publicSlug, conceptUuid) {
  const base = `/${encodeURIComponent(publicSlug)}/editor`;
  return conceptUuid ? `${base}/concepts/${encodeURIComponent(conceptUuid)}` : base;
}
