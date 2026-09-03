import { describe, expect, it } from 'vitest';

import { isStaleDocumentClose } from '../../src/hooks/useYjsProvider';

// Mirrors STALE_DOCUMENT_CLOSE_EVENT in hocuspocus-server/src/extensions/typedb-sync.js:
// the server closes every connection of a room with this event after it detects that a
// client merged a stale document into a freshly loaded room.
describe('isStaleDocumentClose', () => {
  it('recognises the close event the server sends after a stale document merge', () => {
    expect(isStaleDocumentClose({ code: 4205, reason: 'STALE_DOCUMENT' })).toBe(true);
  });

  it('recognises the reason on its own when a proxy rewrites the close code', () => {
    expect(isStaleDocumentClose({ code: 1006, reason: 'STALE_DOCUMENT' })).toBe(true);
  });

  it('ignores ordinary disconnects, auth failures, and missing events', () => {
    expect(isStaleDocumentClose({ code: 1000, reason: '' })).toBe(false);
    expect(isStaleDocumentClose({ code: 1006, reason: '' })).toBe(false);
    expect(isStaleDocumentClose({ code: 4401, reason: 'Unauthorized' })).toBe(false);
    expect(isStaleDocumentClose({ code: 4205, reason: 'Reset Connection' })).toBe(false);
    expect(isStaleDocumentClose(undefined)).toBe(false);
    expect(isStaleDocumentClose(null)).toBe(false);
  });
});
