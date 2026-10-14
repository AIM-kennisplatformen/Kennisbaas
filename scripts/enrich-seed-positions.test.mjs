import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'seed-staging-'));
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'knowledge-graph'));
  await mkdir(join(root, 'bin'));
  await writeFile(join(root, 'scripts/enrich-seed-positions.mjs'), await readFile(new URL('./enrich-seed-positions.mjs', import.meta.url)));
  const canonical = '{"nuggets":[{"id":"canonical","title":"Keep","position":{"x":11,"y":22}}],"edges":[]}\n';
  await writeFile(join(root, 'knowledge-graph/music-seed-data.json'), canonical);
  await writeFile(join(root, 'custom.json'), JSON.stringify({ nuggets: [{ id: 'custom', title: 'Layout input', position: { x: 33, y: 44 } }], edges: [] }));
  await writeFile(join(root, 'docker-compose.yml'), 'services: {}\n');
  await writeFile(join(root, 'docker-compose.override.yml'), 'services: {}\n');
  const docker = join(root, 'bin/docker');
  await writeFile(docker, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('ps')) { console.log('[]'); process.exit(0); }
if (args.includes('up') && args.includes('--build')) {
  const files = args.flatMap((arg, i) => arg === '-f' ? [args[i + 1]] : []);
  const override = files.length > 2 ? JSON.parse(fs.readFileSync(files[2], 'utf8')) : null;
  const mount = override?.services.hocuspocus.volumes[0];
  fs.writeFileSync('observed.json', JSON.stringify({
    canonical: fs.readFileSync('knowledge-graph/music-seed-data.json', 'utf8'),
    mount,
    input: mount ? JSON.parse(fs.readFileSync(mount.source, 'utf8')) : null,
  }));
  console.log('STAGED_INPUT_READY');
  setInterval(() => {}, 1000);
} else process.exit(0);
`);
  await chmod(docker, 0o755);
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, canonical };
}

test('interrupted dry-run delivers custom staging input without changing the canonical seed', async (t) => {
  const { root, canonical } = await fixture(t);
  const child = spawn(process.execPath, [join(root, 'scripts/enrich-seed-positions.mjs'), 'custom.json', '--schema', 'music', '--force', '--dry-run'], {
    cwd: root, detached: true, env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } });
  const exit = once(child, 'exit');
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Staging never reached Compose startup')), 5000);
    child.stdout.on('data', (data) => {
      output += data;
      if (output.includes('STAGED_INPUT_READY')) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Script exited before staging: ${code}`)); });
  });
  process.kill(-child.pid, 'SIGKILL');
  await exit;
  const observed = JSON.parse(await readFile(join(root, 'observed.json'), 'utf8'));
  if (observed.mount) t.after(() => rm(join(observed.mount.source, '..'), { recursive: true, force: true }));
  assert.equal(await readFile(join(root, 'knowledge-graph/music-seed-data.json'), 'utf8'), canonical);
  assert.equal(observed.canonical, canonical);
  assert.equal(observed.mount.target, '/knowledge-graph/music-seed-data.json');
  assert.equal(observed.mount.read_only, true);
  assert.equal(observed.input.nuggets[0].id, 'custom');
  assert.deepEqual(observed.input.nuggets[0].position, { x: 0, y: 0 });
});
