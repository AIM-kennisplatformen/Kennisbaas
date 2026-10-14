// Retain the persisted key and 15-second stale rule used by seeded layout.
// Manual layout uses the same claim so both paths respect the same owner.
export const LAYOUT_CLAIM_KEY = 'auto-seeded-layout';
export const LAYOUT_CLAIM_STALE_MS = 15000;

export function ownsLayoutClaim(doc, claim) {
  if (!doc || !claim) return false;
  const current = doc.getMap('layoutMeta').get(LAYOUT_CLAIM_KEY);
  return current?.status === 'running'
    && current.clientId === claim.clientId && current.startedAt === claim.startedAt;
}

export function claimLayout(doc, now = Date.now()) {
  if (!doc) return null;
  const meta = doc.getMap('layoutMeta');
  const current = meta.get(LAYOUT_CLAIM_KEY);
  if (current?.status === 'running' && now - Number(current.startedAt ?? 0) <= LAYOUT_CLAIM_STALE_MS) return null;
  const claim = { status: 'running', clientId: doc.clientID, startedAt: now };
  meta.set(LAYOUT_CLAIM_KEY, claim);
  return claim;
}

export function completeLayoutClaim(doc, claim, now = Date.now()) {
  if (!ownsLayoutClaim(doc, claim)) return false;
  doc.getMap('layoutMeta').set(LAYOUT_CLAIM_KEY, { status: 'complete', clientId: claim.clientId, completedAt: now });
  return true;
}

export function releaseLayoutClaim(doc, claim) {
  if (!ownsLayoutClaim(doc, claim)) return false;
  doc.getMap('layoutMeta').delete(LAYOUT_CLAIM_KEY);
  return true;
}
