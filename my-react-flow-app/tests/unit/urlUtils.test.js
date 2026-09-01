import { describe, expect, it } from 'vitest';

import { normalizeExternalUrl } from '../../src/utils/urlUtils';

describe('normalizeExternalUrl', () => {
  it('normalizes a trimmed bare domain to HTTPS', () => {
    expect(normalizeExternalUrl('  example.com/path  ')).toBe('https://example.com/path');
  });
});
