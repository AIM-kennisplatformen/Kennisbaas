#!/usr/bin/env node

import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const BACKEND_ROOT = fileURLToPath(new URL('../backend/', import.meta.url));

// On Linux, typedb-driver's native extension is linked against
// libpython3.13.so.1.0, but its RUNPATH only names TypeDB's Bazel build tree.
// Interpreters that find libpython through their own RPATH (uv-managed
// python-build-standalone) then cannot load the driver, so the loader is
// pointed at the interpreter's LIBDIR. The macOS and Windows wheels resolve
// Python symbols from the running interpreter and need nothing.
export async function backendPytestEnvironment(environment = process.env) {
  if (process.platform !== 'linux') return environment;
  const { stdout } = await promisify(execFile)(
    'uv',
    ['run', 'python', '-c', "import sysconfig; print(sysconfig.get_config_var('LIBDIR') or '')"],
    { cwd: BACKEND_ROOT, env: environment },
  );
  const libraryDirectory = stdout.trim();
  if (!libraryDirectory) return environment;
  const existing = environment.LD_LIBRARY_PATH;
  return {
    ...environment,
    LD_LIBRARY_PATH: existing ? `${libraryDirectory}${path.delimiter}${existing}` : libraryDirectory,
  };
}

async function main(pytestArguments) {
  const environment = await backendPytestEnvironment();
  return await new Promise((resolve, reject) => {
    const child = spawn('uv', ['run', 'pytest', ...pytestArguments], {
      cwd: BACKEND_ROOT,
      env: environment,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => {
      console.error('[backend-pytest]', error);
      process.exitCode = 1;
    },
  );
}
