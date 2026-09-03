import { describe, expect, it } from 'vitest';

import { buildKnowledgebasePageTitle } from '../../src/utils/pageTitle';


describe('knowledgebase page title', () => {
  it.each([
    ['demo', 'Jazz Archive | DEMO Kennisbaas'],
    ['development', 'Jazz Archive | DEV Kennisbaas'],
    ['production', 'Jazz Archive | Kennisbaas'],
  ])('uses the %s environment label', (mode, expected) => {
    expect(buildKnowledgebasePageTitle('Jazz Archive', mode)).toBe(expected);
  });
});
