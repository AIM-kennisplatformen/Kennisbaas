import * as Y from 'yjs';

export function encodeStateVector(document) {
  return Buffer.from(Y.encodeStateVector(document)).toString('base64');
}

export function stateVectorCovers(currentBase64, expectedBase64) {
  try {
    const current = Y.decodeStateVector(Buffer.from(currentBase64, 'base64'));
    const expected = Y.decodeStateVector(Buffer.from(expectedBase64, 'base64'));
    for (const [clientId, expectedClock] of expected) {
      if ((current.get(clientId) ?? 0) < expectedClock) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function dirtyWikiVersionSignature(document) {
  return JSON.stringify([...document.__dirtyWikiRootVersions ?? []].sort(([left], [right]) =>
    String(left).localeCompare(String(right))));
}

export function snapshotError(code, message = code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function beforeDeadline(promise, deadline, timeoutError, now, setTimer, clearTimer) {
  const remainingMs = deadline - now();
  if (remainingMs <= 0) throw timeoutError;
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimer(() => reject(timeoutError), remainingMs); }),
    ]);
  } finally {
    clearTimer(timer);
  }
}

async function enqueueSnapshot(documentName, document, persistDocumentSnapshot) {
  const previousStore = document.__storePromise ?? Promise.resolve();
  const currentStore = previousStore.catch(() => undefined).then(
    () => persistDocumentSnapshot(documentName, document),
  );
  document.__storePromise = currentStore;
  return await currentStore;
}

export function createStableSnapshotOperation({
  persistDocumentSnapshot,
  waitForStoreQuiescence = async () => {},
  deadlineMs = 30_000,
  pollMs = 25,
  now = () => Date.now(),
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timer) => clearTimeout(timer),
} = {}) {
  if (typeof persistDocumentSnapshot !== 'function') {
    throw new Error('persistDocumentSnapshot is required');
  }

  return async function persistStableSnapshot({
    documentName,
    document,
    expectedStateVector = null,
    assertCurrent = () => {},
    uncoveredCode = 'STATE_VECTOR_UNCOVERED',
  }) {
    const deadline = now() + deadlineMs;
    const timeoutError = snapshotError('TIMEOUT', `Timed out confirming ${documentName}`);

    while (true) {
      assertCurrent();
      await beforeDeadline(
        waitForStoreQuiescence(documentName),
        deadline,
        timeoutError,
        now,
        setTimer,
        clearTimer,
      );
      assertCurrent();
      const beforeVector = encodeStateVector(document);
      if (expectedStateVector && !stateVectorCovers(beforeVector, expectedStateVector)) {
        if (now() + pollMs >= deadline) {
          throw snapshotError(uncoveredCode, `Document ${documentName} does not cover expected state`);
        }
        await beforeDeadline(
          new Promise((resolve) => setTimer(resolve, pollMs)),
          deadline,
          timeoutError,
          now,
          setTimer,
          clearTimer,
        );
        continue;
      }

      const beforeDirtyWikis = dirtyWikiVersionSignature(document);
      const persisted = await beforeDeadline(
        enqueueSnapshot(documentName, document, persistDocumentSnapshot),
        deadline,
        timeoutError,
        now,
        setTimer,
        clearTimer,
      );
      await beforeDeadline(
        waitForStoreQuiescence(documentName),
        deadline,
        timeoutError,
        now,
        setTimer,
        clearTimer,
      );
      assertCurrent();
      const finalStateVector = encodeStateVector(document);
      const finalDirtyWikis = dirtyWikiVersionSignature(document);
      if (
        beforeVector === finalStateVector
        && beforeDirtyWikis === finalDirtyWikis
        && (!expectedStateVector || stateVectorCovers(finalStateVector, expectedStateVector))
      ) {
        return {
          ...persisted,
          state_vector: finalStateVector,
          persisted_at: persisted?.persisted_at ?? new Date(now()).toISOString(),
        };
      }
    }
  };
}
