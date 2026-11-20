const DEFAULT_BACKEND_URL = 'http://localhost:8000';

function authenticationServiceUnavailable(message) {
  const error = new Error(message);
  error.code = 'AUTHENTICATION_SERVICE_UNAVAILABLE';
  return error;
}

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
    throw authenticationServiceUnavailable(`Authentication service unavailable: ${safeMessage}`);
  }

  if (response.status >= 500) {
    throw authenticationServiceUnavailable(`Authentication service unavailable (HTTP ${response.status}).`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    if (response.ok) {
      throw authenticationServiceUnavailable('Authentication service returned malformed JSON.');
    }
    throw new Error('Authentication service returned malformed JSON.');
  }

  if (!response.ok) {
    const detail = typeof payload?.detail === 'string' ? payload.detail : 'Authentication failed.';
    throw new Error(detail.split(token).join('[REDACTED]'));
  }

  if (!payload || typeof payload !== 'object') {
    throw authenticationServiceUnavailable('Authentication service returned malformed JSON.');
  }

  return payload;
}
