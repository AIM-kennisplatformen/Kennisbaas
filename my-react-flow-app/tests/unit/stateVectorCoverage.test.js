import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { stateVectorCovers } from '../../e2e/support/api-helpers';

function encode(document) {
  return Buffer.from(Y.encodeStateVector(document)).toString('base64');
}

describe('stateVectorCovers', () => {
  it('requires every caller clock to be acknowledged', () => {
    const caller = new Y.Doc();
    const server = new Y.Doc();
    caller.getMap('entities').set('one', { label: 'One' });
    const update = Y.encodeStateAsUpdate(caller);

    expect(stateVectorCovers(encode(server), encode(caller))).toBe(false);

    Y.applyUpdate(server, update);
    expect(stateVectorCovers(encode(server), encode(caller))).toBe(true);

    caller.destroy();
    server.destroy();
  });
});
