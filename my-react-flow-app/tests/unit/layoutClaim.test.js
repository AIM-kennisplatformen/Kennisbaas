import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { claimLayout, ownsLayoutClaim, completeLayoutClaim, releaseLayoutClaim } from '../../src/utils/layoutClaim.js';

const claimKey = 'auto-seeded-layout';

describe('the existing shared layout claim', () => {
  it('rejects a second claimant until the existing 15-second claim expires', () => {
    const doc = new Y.Doc();
    doc.getMap('layoutMeta').set(claimKey, { status: 'running', clientId: 42, startedAt: 1000 });
    expect(claimLayout(doc, 16000)).toBe(null);
    const successor = claimLayout(doc, 16001);
    expect(ownsLayoutClaim(doc, successor)).toBe(true);
    expect(doc.getMap('layoutMeta').get(claimKey)).toEqual({ status: 'running', clientId: doc.clientID, startedAt: 16001 });
    doc.destroy();
  });

  it('does not let an obsolete owner complete or remove its successor', () => {
    const doc = new Y.Doc();
    const first = claimLayout(doc, 1000);
    const successor = claimLayout(doc, 16001);
    expect(completeLayoutClaim(doc, first, 17000)).toBe(false);
    expect(releaseLayoutClaim(doc, first)).toBe(false);
    expect(ownsLayoutClaim(doc, successor)).toBe(true);
    expect(completeLayoutClaim(doc, successor, 18000)).toBe(true);
    expect(doc.getMap('layoutMeta').get(claimKey)).toEqual({ status: 'complete', clientId: doc.clientID, completedAt: 18000 });
    doc.destroy();
  });

  it('allows a new manual request after completion and releases its own cancelled claim', () => {
    const doc = new Y.Doc();
    const first = claimLayout(doc, 1000);
    completeLayoutClaim(doc, first, 2000);
    const next = claimLayout(doc, 3000);
    expect(ownsLayoutClaim(doc, next)).toBe(true);
    expect(releaseLayoutClaim(doc, next)).toBe(true);
    expect(doc.getMap('layoutMeta').has(claimKey)).toBe(false);
    doc.destroy();
  });

  it('converges on one owner after simultaneous claims are synchronized', () => {
    const alice = new Y.Doc();
    const bob = new Y.Doc();
    const a = claimLayout(alice, 1000);
    const b = claimLayout(bob, 1000);
    const updateA = Y.encodeStateAsUpdate(alice);
    const updateB = Y.encodeStateAsUpdate(bob);
    Y.applyUpdate(alice, updateB);
    Y.applyUpdate(bob, updateA);
    expect(alice.getMap('layoutMeta').get(claimKey)).toEqual(bob.getMap('layoutMeta').get(claimKey));
    expect(Number(ownsLayoutClaim(alice, a)) + Number(ownsLayoutClaim(bob, b))).toBe(1);
    const losingDoc = ownsLayoutClaim(alice, a) ? bob : alice;
    const losingClaim = ownsLayoutClaim(alice, a) ? b : a;
    expect(releaseLayoutClaim(losingDoc, losingClaim)).toBe(false);
    alice.destroy();
    bob.destroy();
  });
});
