const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:8000';

export async function verifyTokenWithBackend(token, documentName) {
  if (!token) {
    throw new Error('Authentication required. Please log in again.');
  }

  let response;

  try {
    response = await fetch(`${BACKEND_URL}/auth/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        token,
        document_name: documentName,
      }),
    });
  } catch (error) {
    throw new Error(`Authentication service unavailable: ${error.message}`);
  }

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload?.detail || 'Authentication failed.');
  }

  return payload;
}
