export const HELP_PDF_URL = '/help/kennisbaas-manual.pdf';

export function helpHref({ tab = 'basics', section, row, query = '' } = {}) {
  const base = `/help/${encodeURIComponent(tab)}`;
  if (query.trim()) return `${base}?${new URLSearchParams({ q: query })}`;
  const path = section ? `${base}/${encodeURIComponent(section)}` : base;
  return row ? `${path}#${encodeURIComponent(row)}` : path;
}
