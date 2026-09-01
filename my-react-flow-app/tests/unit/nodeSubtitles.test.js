import { describe, expect, it } from 'vitest';

import { getSubtitleLines } from '../../src/components/CustomNode';


describe('getSubtitleLines', () => {
  it('omits missing, empty, and empty-list values', () => {
    expect(getSubtitleLines({ album: '', tags: [] }, ['missing', 'album', 'tags'])).toEqual([]);
  });

  it('returns one configured non-empty subtitle', () => {
    expect(getSubtitleLines({ release_year: 2034 }, ['release_year', 'album'])).toEqual([
      { attributeName: 'release_year', value: '2034' },
    ]);
  });

  it('preserves schema order rather than object insertion order', () => {
    const entity = { release_year: 2018, album: 'Neon Nights' };
    expect(getSubtitleLines(entity, ['album', 'release_year'])).toEqual([
      { attributeName: 'album', value: 'Neon Nights' },
      { attributeName: 'release_year', value: '2018' },
    ]);
  });

  it('formats multi-values and removes empty members', () => {
    expect(getSubtitleLines({ tags: ['Jazz', '', null, 'Rock'] }, ['tags'])).toEqual([
      { attributeName: 'tags', value: 'Jazz, Rock' },
    ]);
  });
});
