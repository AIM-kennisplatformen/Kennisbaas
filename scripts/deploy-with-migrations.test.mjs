import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  parseOptions, normalizeHost, validateCompose, githubRepository, assertIdle,
  Dokploy, awaitDeployment, proveFence, performRelease,
} from './deploy-with-migrations.mjs';

const COMMIT = 'a'.repeat(40);
const compose = {
  composeId: 'compose-id', appName: 'knowledge-wiki', name: 'Knowledge wiki', branch: 'main', autoDeploy: true,
  sourceType: 'github', composeType: 'docker-compose', owner: 'owner', repository: 'repo',
  composePath: './docker-compose.yml', createEnvFile: true, command: '', serverId: null,
};

function releaseFixture(failure) {
  const live = structuredClone(compose);
  const data = { graph: { label: 'Preserve this', wiki: '# Existing text' }, registry: { owner: 'existing-user' } };
  const state = { publicOpen: true, data, backup: null, schema: 'old', main: 'b'.repeat(40), deployments: [], deploymentsStarted: 0, verified: false };
  const api = { async call(operation, payload) {
    if (operation === 'compose.one') return structuredClone(live);
    if (operation === 'compose.update') { Object.assign(live, payload); return structuredClone(live); }
    if (operation === 'deployment.allByCompose') return structuredClone(state.deployments);
    if (operation === 'deployment.queueList') return [];
    if (operation === 'compose.deploy') {
      assert.equal(state.publicOpen, false, 'Deploy must not admit users before verification');
      assert.equal(state.schema, 'new', 'Deploy must not precede migration');
      state.deploymentsStarted += 1;
      state.deployments.push({ deploymentId: 'release-id', title: payload.title, status: 'done' });
      if (failure === 'lost-deploy-response') throw new Error('Connection lost after accepting deployment');
      return { success: true };
    }
    throw new Error(`Unsupported test API operation ${operation}`);
  } };
  const remote = async (action) => {
    if (action === failure) throw new Error(`Failed ${action}`);
    if (action === 'prepare') return { phase: 'prepared' };
    if (action === 'fence') { state.publicOpen = false; return { publicUrls: [{ url: 'https://app.example' }], marker: 'release' }; }
    if (action === 'quiesce') {
      assert.equal(state.publicOpen, false);
      state.backup = structuredClone(state.data);
      return { phase: 'quiesced' };
    }
    if (action === 'migrate') { assert.deepEqual(state.backup, state.data); state.schema = 'new'; return { phase: 'migrated' }; }
    if (action === 'verify') { assert.deepEqual(state.backup, state.data); state.verified = true; return { phase: 'verified' }; }
    if (action === 'reopen') { assert.equal(state.verified, true); state.publicOpen = true; return { phase: 'complete' }; }
    if (action === 'hold') { state.publicOpen = false; return { phase: 'held' }; }
    throw new Error(`Unsupported test remote action ${action}`);
  };
  return { state, live, context: {
    api, remote, compose: structuredClone(compose), commit: COMMIT,
    config: { releaseId: '20261119-aaaa', appName: compose.appName, commit: COMMIT, expectedMain: state.main },
    git: async (args) => {
      if (args[0] === 'push' && args[2] === `${COMMIT}:refs/heads/main`) {
        assert.equal(live.autoDeploy, false, 'Promoting main must not trigger an ungated auto-deployment');
        assert.equal(state.schema, 'new');
        state.main = COMMIT;
      }
      return args[0] === 'ls-remote' ? `${args.includes('refs/heads/main') ? state.main : COMMIT}\tref` : '';
    },
    confirm: async () => {}, probe: async () => {},
    wait: (client, id, title, previous) => awaitDeployment(client, id, title, previous, { delay: async () => {} }),
    log: () => {},
  } };
}

test('successful release preserves saved data and restores the original deployment settings', async () => {
  const { state, live, context } = releaseFixture();
  await performRelease(context);
  assert.equal(state.publicOpen, true);
  assert.deepEqual(state.data, state.backup);
  assert.equal(state.schema, 'new');
  assert.equal(state.main, COMMIT);
  assert.equal(state.deploymentsStarted, 1);
  assert.equal(live.branch, 'main');
  assert.equal(live.autoDeploy, true);
});

for (const phase of ['migrate', 'verify', 'lost-deploy-response', 'reopen']) {
  test(`${phase} failure leaves data recoverable, public access blocked and auto-deploy disabled`, async () => {
    const { state, live, context } = releaseFixture(phase);
    await assert.rejects(performRelease(context));
    assert.equal(state.publicOpen, false);
    assert.equal(live.autoDeploy, false);
    assert.deepEqual(state.data, state.backup);
    if (phase === 'migrate') assert.equal(state.deploymentsStarted, 0);
    if (phase === 'lost-deploy-response') assert.equal(state.deploymentsStarted, 1, 'An uncertain submission must never be repeated');
  });
}

test('declined authorization leaves both the deployment settings and application untouched', async () => {
  const { state, live, context } = releaseFixture();
  context.confirm = async () => { throw new Error('Declined'); };
  await assert.rejects(performRelease(context), /Declined/);
  assert.equal(live.autoDeploy, true);
  assert.equal(live.branch, 'main');
  assert.equal(state.publicOpen, true);
  assert.equal(state.schema, 'old');
  assert.equal(state.backup, null);
});

test('a failed maintenance probe cannot proceed to a backup or migration', async () => {
  const { state, context } = releaseFixture();
  context.probe = async () => { throw new Error('API host still writable'); };
  await assert.rejects(performRelease(context), /still writable/);
  assert.equal(state.schema, 'old');
  assert.equal(state.backup, null);
  assert.equal(state.publicOpen, false);
});

test('an old completed deployment cannot satisfy the new release gate', async () => {
  const api = { call: async () => [{ deploymentId: 'old', title: 'release', status: 'done' }] };
  await assert.rejects(awaitDeployment(api, 'id', 'release', new Set(['old']), {
    delay: async () => { throw new Error('Still waiting for the new release'); },
  }), /Still waiting/);
});

test('a concurrent deployment refuses reopening even when our own deployment succeeded', async () => {
  const api = { call: async () => [{ deploymentId: 'ours', title: 'release', status: 'done' }, { deploymentId: 'other', title: 'someone else', status: 'done' }] };
  await assert.rejects(awaitDeployment(api, 'id', 'release', new Set()), /intervened/);
});

test('every public route must return this release maintenance marker', async () => {
  const urls = [{ url: 'https://frontend.example' }, { url: 'https://api.example' }];
  const fetcher = async (url) => new Response(null, {
    status: url.includes('api.') ? 200 : 403, headers: { 'x-kennisbaas-maintenance': 'release' },
  });
  await assert.rejects(proveFence(urls, 'release', { fetcher, delay: async () => {}, deadlineMs: 5 }), /not proven/);
  await proveFence(urls, 'release', { fetcher: async () => new Response(null, { status: 403, headers: { 'x-kennisbaas-maintenance': 'release' } }) });
});

test('unsafe destinations, HTTP credentials and unsupported deployments are rejected', () => {
  assert.equal(normalizeHost('ssh://operator@vps.example'), 'operator@vps.example');
  assert.throws(() => normalizeHost('-oProxyCommand=bad'));
  assert.throws(() => normalizeHost('ssh://operator:secret@vps.example'));
  assert.throws(() => parseOptions(['--host', 'vps', '--dokploy-url', 'http://dokploy.example', '--compose-id', 'id']));
  assert.throws(() => parseOptions(['--host', 'vps', '--app-name', 'wiki', '--inspect', '--execute']));
  assert.throws(() => validateCompose({ ...compose, serverId: 'different-server' }, 'owner/repo'));
  assert.throws(() => validateCompose({ ...compose, command: 'compose up -d' }, 'owner/repo'));
  assert.throws(() => validateCompose(compose, 'different/repo'));
  assert.equal(githubRepository('git@github.com:Owner/Repo.git'), 'owner/repo');
  assert.throws(() => assertIdle([], [{ data: { composeId: 'id' }, state: 'waiting' }], 'id'));
});

test('API failures do not echo response bodies containing secrets', async () => {
  const client = new Dokploy('https://dokploy.example', 'private-token', async () => new Response('private-token password=secret', { status: 403 }));
  await assert.rejects(client.call('compose.one', { composeId: 'id' }), (error) => {
    assert.match(error.message, /HTTP 403/);
    assert.doesNotMatch(error.message, /private-token|password=secret/);
    return true;
  });
});

test('remote archive, journal, backup, ownership and data-preservation guards exercise real local storage', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const python = String.raw`
import importlib.util, io, json, pathlib, sqlite3, tarfile, tempfile, unittest
from unittest.mock import patch

def load(name, path):
 spec=importlib.util.spec_from_file_location(name,path); module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module); return module
remote=load('release_remote','scripts/release-remote.py')
database=load('release_database','backend/app/release.py')

class Safety(unittest.TestCase):
 def test_traversal_and_symlinks_cannot_write_outside_archive(self):
  with tempfile.TemporaryDirectory() as root:
   for name,kind in [('../outside',tarfile.REGTYPE),('link',tarfile.SYMTYPE)]:
    data=io.BytesIO()
    with tarfile.open(fileobj=data,mode='w') as archive:
     entry=tarfile.TarInfo(name); entry.type=kind; entry.linkname='/tmp/outside'; archive.addfile(entry)
    data.seek(0)
    with self.assertRaises(ValueError): remote.extract_source(data,pathlib.Path(root)/('out'+str(kind)))
   self.assertFalse((pathlib.Path(root)/'outside').exists())
 def journal(self,rows):
  connection=sqlite3.connect(':memory:'); self.addCleanup(connection.close)
  connection.execute('CREATE TABLE streams(kb_id TEXT,data_epoch TEXT,slug TEXT,accepted_sequence INTEGER,applied_sequence INTEGER)')
  connection.executemany('INSERT INTO streams VALUES(?,?,?,?,?)',rows); return connection
 def test_unloaded_pending_tail_refuses_migration(self):
  with self.assertRaisesRegex(ValueError,'Unapplied'):
   remote.check_journal(self.journal([('unloaded','epoch','unloaded',3,2)]),{'knowledgebases':[]})
 def test_checkpoint_cannot_outlive_its_ledger(self):
  baseline={'knowledgebases':[{'kb_id':'kb','slug':'music','checkpoint':{'data_epoch':'epoch','applied_sequence':4}}]}
  with self.assertRaisesRegex(ValueError,'no matching'):
   remote.check_journal(self.journal([]),baseline)
  with self.assertRaisesRegex(ValueError,'disagree'):
   remote.check_journal(self.journal([('kb','epoch','music',3,3)]),baseline)
 def test_backup_refuses_live_writers_before_creating_archive(self):
  with tempfile.TemporaryDirectory() as root, patch.object(remote,'ROOT',pathlib.Path(root)/'state'), patch.object(remote,'BACKUPS',pathlib.Path(root)/'backups'):
   release=remote.Release({'appName':'wiki','releaseId':'release','commit':'a'*40})
   release.state={'original':{'containers':{'typedb':'live'}}}
   with patch.object(remote,'inspect_container',return_value={'State':{'Running':True}}), self.assertRaisesRegex(ValueError,'all four'):
    release.cold_backups('drained')
   self.assertFalse(release.backup.exists())
 def test_failure_gate_is_durable_and_cannot_replace_another_owner(self):
  with tempfile.TemporaryDirectory() as root, patch.object(remote,'ROOT',pathlib.Path(root)/'state'), patch.object(remote,'BACKUPS',pathlib.Path(root)/'backups'):
   release=remote.Release({'appName':'wiki','releaseId':'release','commit':'a'*40}); release.root.mkdir(parents=True)
   gate=pathlib.Path(root)/'gate.yml'
   release.state={'phase':'migrated','gate':str(gate),'original':{'publicUrls':[{'url':'https://app.example','service':'frontend'}]}}
   release.hold(); self.assertTrue(gate.exists()); self.assertEqual(json.loads(release.marker.read_text())['releaseId'],'release')
   self.assertEqual(release.state['heldAtPhase'],'migrated')
   before=gate.read_bytes(); remote.write_json(release.marker,{'releaseId':'another'})
   with self.assertRaisesRegex(ValueError,'Another release'): release.hold()
   self.assertEqual(gate.read_bytes(),before)
 def test_attribute_values_are_not_lost_to_their_empty_runtime_model(self):
  class Attribute:
   __type_id__='{"kind":"attribute","label":"password_hash"}'
   def __init__(self,value): self.value=value
   def runtime_values(self): return {}
  self.assertEqual(database.canonical(Attribute('retained')), 'retained')
  self.assertNotEqual(database.fingerprint(Attribute('retained')),database.fingerprint(Attribute('changed')))
 def test_data_fingerprint_preserves_text_identity_and_relation_values(self):
  before={'concepts':[{'id':'one','wiki':'# text','tags':['a','b']},{'id':'two','label':'two'}],'arrows':[{'source':'one','target':'two'}]}
  reordered={'arrows':[{'target':'two','source':'one'}],'concepts':[{'label':'two','id':'two'},{'tags':['b','a'],'wiki':'# text','id':'one'}]}
  self.assertEqual(database.fingerprint(before),database.fingerprint(reordered))
  changed=json.loads(json.dumps(before)); changed['concepts'][0]['wiki']='lost'
  with self.assertRaises(ValueError): database.assert_preserved({'hash':database.fingerprint(before)},{'hash':database.fingerprint(changed)})
 def test_missing_journal_and_duplicate_kb_never_create_a_database(self):
  baseline={'registry':'registry','knowledgebases':[{'workspace':'music','database':'music_kb','kb_id':'one'}]}
  class Existing:
   def database_exists(self,name): return name!='music_kb__tbv2_journal'
  with self.assertRaisesRegex(ValueError,'missing'): database.require_databases(baseline,Existing())
  baseline['knowledgebases'].append(dict(baseline['knowledgebases'][0]))
  with self.assertRaisesRegex(ValueError,'Duplicate'): database.targets(baseline)

unittest.main()
`;
  await promisify(execFile)('python3', ['-c', python], { cwd: root });
});
