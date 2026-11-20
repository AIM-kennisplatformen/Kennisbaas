const PREFIX = 'kb:changes-ack:';

export const changesAcknowledgmentKey = (kbId, accountId) => `${PREFIX}${JSON.stringify([kbId, accountId])}`;

export function parseChangesAcknowledgment(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) return 0;
  const sequence = Number(value);
  return Number.isSafeInteger(sequence) ? sequence : 0;
}

export function readChangesAcknowledgment(key) {
  try {
    return parseChangesAcknowledgment(window.localStorage.getItem(key));
  } catch {
    return 0;
  }
}

export function writeChangesAcknowledgment(key, sequence) {
  try {
    window.localStorage.setItem(key, String(sequence));
  } catch {
    // Reading still acknowledges in this mounted drawer, but not after a reload.
  }
}
