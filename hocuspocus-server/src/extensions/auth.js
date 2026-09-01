const DEFAULT_BACKEND_URL = 'http://localhost:8000';

export async function verifyTokenWithBackend(
  token,
  documentName,
  {
    backendUrl = process.env.BACKEND_URL || DEFAULT_BACKEND_URL,
    fetchImpl = fetch,
  } = {},
) {
  if (!token) {
    throw new Error('Authentication required. Please log in again.');
  }

  let response;
  try {
    response = await fetchImpl(`${backendUrl.replace(/\/$/, '')}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, document_name: documentName }),
    });
  } catch (error) {
    const safeMessage = String(error?.message ?? error).split(token).join('[REDACTED]');
    throw new Error(`Authentication service unavailable: ${safeMessage}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('Authentication service returned malformed JSON.');
  }

  if (!response.ok) {
    const detail = typeof payload?.detail === 'string' ? payload.detail : 'Authentication failed.';
    throw new Error(detail.split(token).join('[REDACTED]'));
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('Authentication service returned malformed JSON.');
  }

  return payload;
}
