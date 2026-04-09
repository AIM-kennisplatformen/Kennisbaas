const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

function envFlag(name: 'E2E_VERBOSE' | 'E2E_QUIET'): boolean {
  const value = process.env[name];
  if (!value) return false;
  return TRUE_VALUES.has(value.toLowerCase());
}

export const isE2EVerbose = envFlag('E2E_VERBOSE');
export const isE2EQuiet = envFlag('E2E_QUIET');

export function assertValidLoggingEnv(): void {
  if (isE2EVerbose && isE2EQuiet) {
    throw new Error('E2E_VERBOSE and E2E_QUIET cannot both be set. Unset one before running tests.');
  }
}

export function logInfo(message: string, ...args: unknown[]): void {
  if (!isE2EVerbose || isE2EQuiet) return;
  console.log(message, ...args);
}

export function logWarn(message: string, ...args: unknown[]): void {
  if (isE2EQuiet) return;
  console.warn(message, ...args);
}

export function logError(message: string, ...args: unknown[]): void {
  if (isE2EQuiet) return;
  console.error(message, ...args);
}

export function shouldForwardBrowserConsole(type: string): boolean {
  if (isE2EQuiet) return false;
  if (isE2EVerbose) return true;

  return type === 'error' || type === 'warn' || type === 'warning';
}
