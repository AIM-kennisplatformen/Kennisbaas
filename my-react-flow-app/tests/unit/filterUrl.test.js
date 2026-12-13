import { describe, expect, it } from 'vitest';
import { conceptLocation, readFilter, withFilter } from '../../src/search/filterUrl.js';

describe('readFilter', () => {
  it.each([
    ['', ''],
    ['?help=1', ''],
    ['?filter=', ''],
    ['?filter=type%3Aband', 'type:band'],
    ['?filter=born%3A1920..1929%2C1930&panel=x', 'born:1920..1929,1930'],
    ['?filter=a+b', 'a b'],
  ])('reads %s', (search, expected) => {
    expect(readFilter(new URLSearchParams(search))).toBe(expected);
  });
});

describe('withFilter', () => {
  it.each([
    ['', 'type:band', 'filter=type%3Aband'],
    ['?help=1&panel=x', 'type:band', 'help=1&panel=x&filter=type%3Aband'],
    ['?filter=old&help=1', 'new', 'filter=new&help=1'],
    ['?filter=old&help=1', '', 'help=1'],
    ['?help=1', '', 'help=1'],
    ['?filter=old', '', ''],
  ])('applies %s + %j', (search, text, expected) => {
    expect(withFilter(new URLSearchParams(search), text).toString()).toBe(expected);
  });

  it('leaves the input untouched', () => {
    const input = new URLSearchParams('?filter=old&help=1');
    const out = withFilter(input, 'new');
    expect(out).not.toBe(input);
    expect(input.toString()).toBe('filter=old&help=1');
  });
});

describe('conceptLocation', () => {
  it.each([
    ['music', null, '', '/music/editor'],
    ['music', null, '?filter=type%3Aband', '/music/editor?filter=type%3Aband'],
    ['music', 'abc-1', '', '/music/editor/concepts/abc-1'],
    ['music', 'abc-1', '?filter=x&help=1', '/music/editor/concepts/abc-1?filter=x&help=1'],
    ['my kb/x', 'a b/c', '?filter=x', '/my%20kb%2Fx/editor/concepts/a%20b%2Fc?filter=x'],
    ['music', undefined, '?a=1', '/music/editor?a=1'],
  ])('%s %s %s', (slug, id, search, expected) => {
    expect(conceptLocation(slug, id, search)).toBe(expected);
  });
});
