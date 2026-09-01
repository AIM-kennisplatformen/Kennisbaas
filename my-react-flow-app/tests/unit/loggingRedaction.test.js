import { describe, expect, it } from 'vitest';

import { redactCredentials, redactDiagnosticUrl } from '../../e2e/support/logging';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature';

describe('E2E credential redaction', () => {
  it('redacts browser messages before logging or storage', () => {
    const message = `Bearer secret-value ${JWT} {"password":"visible"} {\\"token\\":\\"escaped\\"}`;

    expect(redactCredentials(message)).toBe(
      'Bearer [REDACTED] [REDACTED_JWT] {"password":"[REDACTED]"} {\\"token\\":\\"[REDACTED]\\"}',
    );
  });

  it('redacts credential query values from diagnostic URLs', () => {
    expect(redactDiagnosticUrl('http://localhost/reset?token=secret&next=%2Fadmin')).toBe(
      'http://localhost/reset?token=[REDACTED]&next=%2Fadmin',
    );
  });
});
