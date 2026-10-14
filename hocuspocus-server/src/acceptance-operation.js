export function acceptanceError(code, message = code) {
  return Object.assign(new Error(message), { code });
}

export function createAcceptanceOperation({
  acceptDocumentChanges,
  deadlineMs = 30_000,
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timer) => clearTimeout(timer),
} = {}) {
  if (typeof acceptDocumentChanges !== 'function') throw new Error('acceptDocumentChanges is required');
  return function acceptCapturedRevision({ documentName, document, assertCurrent = () => {} }) {
    assertCurrent();
    // Capture happens inside this call, before scheduling or awaiting anything.
    const acceptance = acceptDocumentChanges(documentName, document);
    let timer;
    return Promise.race([
      acceptance,
      new Promise((_, reject) => {
        timer = setTimer(() => reject(acceptanceError('TIMEOUT', `Timed out accepting ${documentName}`)), deadlineMs);
      }),
    ]).then((receipt) => {
      assertCurrent();
      return receipt;
    }).finally(() => clearTimer(timer));
  };
}
