import { describe, expect, it } from 'vitest';

import { buildKnowledgebasePageTitle } from '../../src/utils/pageTitle';


describe('knowledgebase page title', () => {
  it('shows the knowledgebase name with the exact product name', () => {
    expect(buildKnowledgebasePageTitle('Jazz Archive')).toBe('Jazz Archive | Kennisbaas');
  });

  it.each([undefined, null, '', '  '])('uses only the product name when no knowledgebase is open (%s)', (name) => {
    expect(buildKnowledgebasePageTitle(name)).toBe('Kennisbaas');
  });
});
