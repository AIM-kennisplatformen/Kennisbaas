export const APP_MODE = import.meta.env.VITE_APP_MODE
  || (import.meta.env.DEV ? 'development' : 'production');

const BRAND_BY_MODE = {
  demo: 'DEMO Kennisbaas',
  development: 'DEV Kennisbaas',
};

export function buildKnowledgebasePageTitle(knowledgebaseName, mode = APP_MODE) {
  const brand = BRAND_BY_MODE[mode] || 'Kennisbaas';
  return `${knowledgebaseName} | ${brand}`;
}
