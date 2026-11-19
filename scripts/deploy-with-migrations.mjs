#!/usr/bin/env node
/** A manual, maintenance-window release. No mutation without --execute + confirmation. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const HELP = `Usage:
  node scripts/deploy-with-migrations.mjs --host USER@HOST --app-name PROJECT --inspect
  node scripts/deploy-with-migrations.mjs --host USER@HOST --dokploy-url https://HOST --compose-id ID [--ref development] [--execute]

Default: read-only release plan. --execute also requires typing PROJECT@FULL_COMMIT.
Requires Node 22+, Git, SSH key authentication, passwordless sudo for Docker/Python,
and DOKPLOY_API_KEY in your workstation environment. Never pass tokens as arguments.

--inspect             Inspect the existing remote Compose project without an API token.
--app-name PROJECT    Exact Compose project, required only with --inspect.
--ref BRANCH          Pushed integration branch to release (default development).
--execute             Build, fence, back up, migrate, deploy, verify, reopen.
--help                Show this help without connecting or changing anything.

Auto-deploy is disabled before this script fast-forwards origin/main. It publishes
a unique release tag, and Dokploy deploys that pinned tag after migration checks.
The original main/auto-deploy settings return only after verification.
Do not push/deploy/change configuration concurrently. No automatic data rollback.
`;

export function normalizeHost(input) {
  let host = input;
  if (input.startsWith('ssh://')) {
    const value = new URL(input);
    if (value.password || value.port || value.search || value.hash || !['', '/'].includes(value.pathname)) {
      throw new Error('Use an SSH alias for custom ports; do not include passwords or paths.');
    }
    host = `${value.username ? `${value.username}@` : ''}${value.hostname}`;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_.@\[\]:-]*$/.test(host)) throw new Error('Invalid SSH destination.');
  return host;
}

export function parseOptions(args) {
  const options = { ref: 'development', execute: false, inspect: false, help: false };
  const values = new Map([['--host', 'host'], ['--dokploy-url', 'dokployUrl'], ['--compose-id', 'composeId'],
    ['--ref', 'ref'], ['--app-name', 'appName']]);
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (values.has(option)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${option}`);
      options[values.get(option)] = value;
    } else if (option === '--execute') options.execute = true;
    else if (option === '--inspect') options.inspect = true;
    else if (option === '--help' || option === '-h') options.help = true;
    else throw new Error(`Unknown option: ${option}`);
  }
  if (options.help) return options;
  if (!options.host) throw new Error('--host is required.');
  options.host = normalizeHost(options.host);
  if (options.inspect) {
    if (!options.appName || options.execute) throw new Error('--inspect requires --app-name and cannot execute a release.');
  } else {
    if (!options.dokployUrl || !options.composeId) throw new Error('--dokploy-url and --compose-id are required.');
    const url = new URL(options.dokployUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('Dokploy URL must be an HTTPS origin without credentials or a path.');
    }
    options.dokployUrl = url.origin;
    if (!/^[A-Za-z0-9_/-]+$/.test(options.ref) || options.ref.startsWith('-')) throw new Error('Use a branch name for --ref.');
  }
  return options;
}

function childEnvironment() {
  const environment = { ...process.env };
  delete environment.DOKPLOY_API_KEY;
  return environment;
}

function subprocess(program, args, { input, cwd = ROOT, pipeFrom } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env: childEnvironment(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') reject(error); });
    child.once('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${program} failed (${code}). ${stderr.trim()}`));
    });
    if (pipeFrom) pipeFrom.pipe(child.stdin);
    else child.stdin.end(input ?? '');
  });
}

export function githubRepository(remote) {
  const match = remote.match(/^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (!match) throw new Error('The release repository must use a GitHub origin.');
  return `${match[1]}/${match[2]}`.toLowerCase();
}

export function validateCompose(compose, repository) {
  if (compose.sourceType !== 'github' || compose.composeType !== 'docker-compose' || compose.serverId
    || compose.buildServerId || compose.command || compose.isolatedDeployment || compose.randomize
    || compose.composePath !== './docker-compose.yml' && compose.composePath !== 'docker-compose.yml'
    || !compose.createEnvFile || (compose.mounts?.length ?? 0) > 0) {
    throw new Error('Requires a local GitHub Docker Compose deployment, default command, base Compose path, generated .env and no extra file mounts/isolation.');
  }
  if (`${compose.owner}/${compose.repository}`.toLowerCase() !== repository) {
    throw new Error('Dokploy repository does not match this checkout.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(compose.appName) || !compose.branch || typeof compose.autoDeploy !== 'boolean') {
    throw new Error('Dokploy returned incomplete release configuration.');
  }
}

export function assertIdle(deployments, queue, composeId) {
  if (!Array.isArray(deployments) || !Array.isArray(queue)) throw new Error('Cannot establish deployment/queue state.');
  if (deployments.some((item) => item.status === 'running') || queue.some((job) => job.data?.composeId === composeId
    && !['completed', 'failed'].includes(job.state))) {
    throw new Error('A deployment is running or queued. Settle it before releasing.');
  }
}

function configurationHash(compose) {
  const { branch, autoDeploy, composeStatus, ...configuration } = compose;
  // Deployment records/status are mutable; configuration and credentials are not.
  delete configuration.deployments;
  delete configuration.updatedAt;
  return createHash('sha256').update(JSON.stringify(configuration)).digest('hex');
}

export class Dokploy {
  constructor(origin, token, fetcher = fetch) {
    if (!token) throw new Error('Set DOKPLOY_API_KEY privately in your workstation environment.');
    this.origin = origin;
    this.token = token;
    this.fetcher = fetcher;
  }

  async call(operation, payload, method = 'GET') {
    const url = new URL(`/api/${operation}`, this.origin);
    if (method === 'GET') for (const [name, value] of Object.entries(payload ?? {})) url.searchParams.set(name, value);
    const response = await this.fetcher(url, {
      method, headers: { 'x-api-key': this.token, 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(payload),
      redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Dokploy ${operation} returned HTTP ${response.status}. No request was retried.`);
    return response.json();
  }
}

async function idle(api, composeId) {
  const [deployments, queue] = await Promise.all([
    api.call('deployment.allByCompose', { composeId }), api.call('deployment.queueList'),
  ]);
  assertIdle(deployments, queue, composeId);
  return deployments;
}

export async function awaitDeployment(api, composeId, title, previousIds, { delay = sleep, deadlineMs = 3_600_000 } = {}) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const deployments = await api.call('deployment.allByCompose', { composeId });
    if (!Array.isArray(deployments)) throw new Error('Invalid deployment response.');
    const fresh = deployments.filter((item) => !previousIds.has(item.deploymentId));
    if (fresh.some((item) => item.title !== title) || fresh.length > 1) throw new Error('Another deployment intervened; maintenance remains enabled.');
    const deployment = fresh.find((item) => item.title === title);
    if (deployment?.status === 'done') return deployment;
    if (deployment && deployment.status !== 'running') throw new Error(`Release deployment ended with ${deployment.status}.`);
    await delay(3000);
  }
  throw new Error('Deployment deadline expired. Do not trigger another deployment before inspecting the queue.');
}

export async function proveFence(urls, marker, { fetcher = fetch, delay = sleep, deadlineMs = 30_000 } = {}) {
  if (!Array.isArray(urls) || urls.length === 0) throw new Error('No public routes to fence.');
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    let complete = true;
    for (const { url } of urls) {
      try {
        const response = await fetcher(`${url}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) });
        if (response.status !== 403 || response.headers.get('x-kennisbaas-maintenance') !== marker) complete = false;
      } catch { complete = false; }
    }
    if (complete) return;
    await delay(1000);
  }
  throw new Error('Maintenance was not proven on every public host. No drain or migration was started.');
}

async function confirmation(plan) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('--execute requires an interactive terminal.');
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\nThis will disable auto-deploy, publish a release tag, interrupt access, start stopped services for private recovery, back up storage, migrate, fast-forward origin/main and deploy.');
    console.log('Users must finish and confirm their edits first. Offline unaccepted edits cannot be preserved by this script.');
    const expected = `${plan.appName}@${plan.commit}`;
    if (await prompt.question(`Type ${expected} to authorize this release: `) !== expected) throw new Error('Release not authorized; nothing changed.');
  } finally { prompt.close(); }
}

export async function performRelease(context) {
  const { api, compose, commit, config, remote, git, archive, confirm = confirmation, probe = proveFence, wait = awaitDeployment, log = console.log } = context;
  const composeId = compose.composeId;
  const originalHash = configurationHash(compose);
  const title = `Migration release ${config.releaseId}`;
  const tag = `kennisbaas-release-${config.releaseId}`;
  let gateAttempted = false;
  let changed = false;
  await confirm({ appName: compose.appName, commit, tag });
  try {
    // Claim deployment control before any build can overlap an auto-deploy.
    changed = true;
    await api.call('compose.update', { composeId, autoDeploy: false }, 'POST');
    await idle(api, composeId);
    const current = await api.call('compose.one', { composeId });
    if (current.autoDeploy !== false || current.branch !== compose.branch || configurationHash(current) !== originalHash) {
      throw new Error('Deployment configuration changed before preparation.');
    }
    await git(['tag', tag, commit]);
    await git(['push', 'origin', `refs/tags/${tag}`]);
    const tagged = await git(['ls-remote', 'origin', `refs/tags/${tag}`]);
    if (tagged.split(/\s/)[0] !== commit) throw new Error('Published release tag does not match the reviewed commit.');
    log('Building matching release images. The running application is not replaced yet.');
    log(JSON.stringify(await remote('prepare', config, archive), null, 2));
    gateAttempted = true;
    const gate = await remote('fence', config);
    await probe(gate.publicUrls, gate.marker);
    log('Public maintenance confirmed. Draining, then taking cold paired backups.');
    log(JSON.stringify(await remote('quiesce', config), null, 2));
    log('Applying and verifying every registry/knowledgebase migration.');
    log(JSON.stringify(await remote('migrate', config), null, 2));
    const before = await api.call('compose.one', { composeId });
    if (before.autoDeploy !== false || before.branch !== compose.branch || configurationHash(before) !== originalHash) {
      throw new Error('Dokploy configuration changed during maintenance.');
    }
    const deployments = await idle(api, composeId);
    const mainHead = await git(['ls-remote', '--heads', 'origin', 'refs/heads/main']);
    if (mainHead.split(/\s/)[0] !== config.expectedMain) throw new Error('origin/main changed during this release.');
    await git(['push', 'origin', `${commit}:refs/heads/main`]);
    const promoted = await git(['ls-remote', '--heads', 'origin', 'refs/heads/main']);
    if (promoted.split(/\s/)[0] !== commit) throw new Error('origin/main was not promoted to the reviewed commit.');
    await api.call('compose.update', { composeId, branch: tag, autoDeploy: false }, 'POST');
    const pinned = await api.call('compose.one', { composeId });
    if (pinned.branch !== tag || pinned.autoDeploy !== false || configurationHash(pinned) !== originalHash) throw new Error('Dokploy did not retain the pinned source.');
    // Submission may succeed even if its response is lost. Never retry this POST.
    await api.call('compose.deploy', { composeId, title, description: `Reviewed commit ${commit}; paired backups and migrations verified`, freshVolumes: false }, 'POST');
    await wait(api, composeId, title, new Set(deployments.map((item) => item.deploymentId)));
    log(JSON.stringify(await remote('verify', config), null, 2));
    const released = await api.call('compose.one', { composeId });
    if (released.branch !== tag || released.autoDeploy !== false || configurationHash(released) !== originalHash) throw new Error('Release configuration changed during deployment.');
    // Restore the source while the gate still protects every public route.
    await api.call('compose.update', { composeId, branch: compose.branch, autoDeploy: false }, 'POST');
    const restored = await api.call('compose.one', { composeId });
    if (restored.branch !== compose.branch || restored.autoDeploy !== false || configurationHash(restored) !== originalHash) throw new Error('Could not verify the restored deployment source.');
    await remote('reopen', config);
    await api.call('compose.update', { composeId, autoDeploy: compose.autoDeploy }, 'POST');
    const finished = await api.call('compose.one', { composeId });
    if (finished.branch !== compose.branch || finished.autoDeploy !== compose.autoDeploy || configurationHash(finished) !== originalHash) throw new Error('Could not verify the final deployment settings.');
    log(`Release ${commit} deployed. Source restored to ${compose.branch}; auto-deploy ${compose.autoDeploy ? 'enabled' : 'disabled'}.`);
  } catch (error) {
    if (gateAttempted) {
      try { await remote('hold', config); }
      catch { log('Could not confirm the maintenance gate over SSH. Treat public access and ownership as uncertain.'); }
    }
    if (changed) {
      try { await api.call('compose.update', { composeId, autoDeploy: false }, 'POST'); }
      catch { log('Could not confirm disabled auto-deploy. Disable it in Dokploy before any further push.'); }
    }
    if (changed) log(`Release stopped. Leave auto-deploy disabled. Inspect /var/lib/kennisbaas-releases/${compose.appName}/${config.releaseId}/state.json and /var/backups/kennisbaas/${compose.appName}/${config.releaseId}. Never restore TypeDB without its matching collaboration journal.`);
    throw error;
  }
}

async function main(args) {
  const options = parseOptions(args);
  if (options.help) { console.log(HELP); return; }
  const worker = (await readFile(new URL('./release-remote.py', import.meta.url))).toString('base64');
  const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
  const remote = async (action, config, source) => {
    const script = `import base64;exec(compile(base64.b64decode('${worker}'),'<release-worker>','exec'))`;
    const command = ['sudo', '-n', 'python3', '-c', script, action, Buffer.from(JSON.stringify(config)).toString('base64')].map(quote).join(' ');
    let archiveProcess;
    if (source) archiveProcess = spawn('git', ['archive', '--format=tar', config.commit, 'backend', 'hocuspocus-server', 'knowledge-graph', 'my-react-flow-app', 'docker-compose.yml'], { cwd: ROOT, env: childEnvironment(), stdio: ['ignore', 'pipe', 'inherit'] });
    const archiveDone = archiveProcess && new Promise((resolve, reject) => {
      archiveProcess.once('error', reject);
      archiveProcess.once('close', (code) => code === 0 ? resolve() : reject(new Error('Git archive failed.')));
    });
    try {
      const [output] = await Promise.all([
        subprocess('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', options.host, command], { pipeFrom: archiveProcess?.stdout }),
        archiveDone,
      ]);
      return JSON.parse(output);
    } finally {
      if (archiveProcess && archiveProcess.exitCode === null) archiveProcess.kill('SIGTERM');
    }
  };
  if (options.inspect) {
    console.log(JSON.stringify(await remote('inspect', { appName: options.appName }), null, 2));
    return;
  }
  const api = new Dokploy(options.dokployUrl, process.env.DOKPLOY_API_KEY);
  const compose = await api.call('compose.one', { composeId: options.composeId });
  const git = (arguments_) => subprocess('git', arguments_);
  validateCompose(compose, githubRepository(await git(['remote', 'get-url', 'origin'])));
  if (compose.branch !== 'main') throw new Error('Dokploy must track main before beginning a release; reconcile any interrupted release first.');
  const commit = await git(['rev-parse', '--verify', `${options.ref}^{commit}`]);
  const remoteHead = await git(['ls-remote', '--heads', 'origin', `refs/heads/${options.ref}`]);
  if (remoteHead.split(/\s/)[0] !== commit) throw new Error('Selected local branch must match its pushed origin branch. Fetch/commit/push before releasing.');
  const expectedMain = (await git(['ls-remote', '--heads', 'origin', 'refs/heads/main'])).split(/\s/)[0];
  const integrationHead = (await git(['ls-remote', '--heads', 'origin', 'refs/heads/development'])).split(/\s/)[0];
  if (commit !== integrationHead && commit !== expectedMain) throw new Error('Release the current tested development or main commit, not an unmerged feature branch.');
  await git(['merge-base', '--is-ancestor', expectedMain, commit]);
  await git(['cat-file', '-e', `${commit}:backend/app/release.py`]);
  await idle(api, options.composeId);
  const observed = await remote('inspect', { appName: compose.appName });
  const releaseId = `${new Date().toISOString().replace(/[-:.]/g, '').replace('Z', '')}-${commit.slice(0, 12)}`;
  const config = { appName: compose.appName, releaseId, commit, expectedMain,
    dokploy: { composeId: options.composeId, originalBranch: compose.branch, originalAutoDeploy: compose.autoDeploy } };
  console.log(JSON.stringify({ mode: options.execute ? 'execute after confirmation' : 'read-only plan',
    ssh: options.host, application: compose.name, appName: compose.appName, currentCommit: observed.commit,
    currentState: observed.state, releaseCommit: commit, releaseTag: `kennisbaas-release-${releaseId}`,
    publicUrls: observed.publicUrls, backupPath: `/var/backups/kennisbaas/${compose.appName}/${releaseId}` }, null, 2));
  if (!options.execute) { console.log('No changes made. Add --execute when the release gates and maintenance window are approved.'); return; }
  await performRelease({ api, compose, commit, config, remote, git, archive: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(`[release] ${error.message}`); process.exitCode = 1; });
}
