import { describe, expect, it } from 'vitest';

import {
  awaitExactAcceptanceReceipt,
  exactAcceptanceReceipt,
  receiptMatchesRoom,
} from '../../src/collaboration/acceptanceReceipt';

const DOCUMENT = { name: 'doc' };
const CONTEXT = { document: DOCUMENT, generation: 'gen-1' };
const SERVER_RECEIPT = {
  status: 'ok', kb_id: 'kb-1', data_epoch: 'epoch-1', accepted_sequence: 7, applied_sequence: 5,
};

function state(overrides = {}) {
  return {
    context: CONTEXT,
    cached: { document: DOCUMENT, generation: 'gen-1', revision: 3, receipt: SERVER_RECEIPT },
    revision: 3,
    hasCapacity: true,
    ...overrides,
  };
}

describe('exactAcceptanceReceipt', () => {
  it('returns only the API receipt fields, stamped with the room generation', () => {
    expect(exactAcceptanceReceipt(state())).toEqual({
      kb_id: 'kb-1', data_epoch: 'epoch-1', accepted_sequence: 7, room_generation: 'gen-1',
    });
  });

  it.each([
    ['the document changed', { cached: { document: {}, generation: 'gen-1', revision: 3, receipt: SERVER_RECEIPT } }],
    ['the generation changed', { cached: { document: DOCUMENT, generation: 'gen-0', revision: 3, receipt: SERVER_RECEIPT } }],
    ['an edit landed after the receipt', { revision: 4 }],
    ['the transport has no capacity', { hasCapacity: false }],
    ['nothing was accepted yet', { cached: null }],
    ['the context was retired', { context: null }],
  ])('refuses a stale receipt when %s', (_name, overrides) => {
    expect(exactAcceptanceReceipt(state(overrides))).toBeNull();
  });
});

describe('awaitExactAcceptanceReceipt', () => {
  it('asks for acceptance and returns the receipt for the revision it confirmed', async () => {
    let current = state({ cached: null, revision: 3 });
    const confirm = async () => {
      current = state();
      return true;
    };

    await expect(awaitExactAcceptanceReceipt({ confirm, current: () => current }))
      .resolves.toMatchObject({ accepted_sequence: 7 });
  });

  it('confirms again when an edit lands while it waits, and never returns the older receipt', async () => {
    let current = state();
    let calls = 0;
    const confirm = async () => {
      calls += 1;
      if (calls === 1) {
        current = state({ revision: 4 });
      } else {
        current = state({
          revision: 4,
          cached: { document: DOCUMENT, generation: 'gen-1', revision: 4, receipt: { ...SERVER_RECEIPT, accepted_sequence: 9 } },
        });
      }
      return true;
    };

    const receipt = await awaitExactAcceptanceReceipt({ confirm, current: () => current });

    expect(calls).toBe(2);
    expect(receipt.accepted_sequence).toBe(9);
  });

  it('gives up with null when edits keep arriving', async () => {
    let revision = 3;
    const confirm = async () => {
      revision += 1;
      return true;
    };

    const receipt = await awaitExactAcceptanceReceipt({
      confirm,
      current: () => state({ revision }),
      attempts: 3,
    });

    expect(receipt).toBeNull();
  });

  it('returns null when the transport replaced the room context while waiting', async () => {
    let current = state({ cached: null });
    const confirm = async () => {
      current = state({ context: { document: DOCUMENT, generation: 'gen-1' } });
      return true;
    };

    await expect(awaitExactAcceptanceReceipt({ confirm, current: () => current })).resolves.toBeNull();
  });

  it('returns null when acceptance fails', async () => {
    await expect(awaitExactAcceptanceReceipt({
      confirm: async () => false,
      current: () => state(),
    })).resolves.toBeNull();
  });
});

describe('receiptMatchesRoom', () => {
  it('accepts only the knowledgebase and generation the caller is editing', () => {
    const receipt = { kb_id: 'kb-1', data_epoch: 'e', accepted_sequence: 1, room_generation: 'gen-1' };

    expect(receiptMatchesRoom(receipt, { kbId: 'kb-1', roomGeneration: 'gen-1' })).toBe(true);
    expect(receiptMatchesRoom(receipt, { kbId: 'kb-2', roomGeneration: 'gen-1' })).toBe(false);
    expect(receiptMatchesRoom(receipt, { kbId: 'kb-1', roomGeneration: 'gen-2' })).toBe(false);
    expect(receiptMatchesRoom(null, { kbId: 'kb-1', roomGeneration: 'gen-1' })).toBe(false);
  });
});
