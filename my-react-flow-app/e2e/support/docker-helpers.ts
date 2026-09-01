import { execSync } from 'node:child_process';

export function composeDown(cwd?: string): string {
  return execSync('docker compose down --remove-orphans', {
    cwd,
    stdio: 'pipe',
    encoding: 'utf-8',
  });
}
