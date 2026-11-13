export function buildKnowledgebasePageTitle(knowledgebaseName) {
  return knowledgebaseName?.trim() ? `${knowledgebaseName} | Kennisbaas` : 'Kennisbaas';
}
