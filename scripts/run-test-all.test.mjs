import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { stripVTControlCharacters } from 'node:util';

import { parseArguments, runTestSuites } from './run-test-all.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'run-test-all-test-'));
after(() => rmSync(directory, { recursive: true, force: true }));

// A lane that exits with `code` and records that it ran.
const lane = (name, code) => ({
  name,
  id: name.toLowerCase(),
  command: process.execPath,
  args: ['-e', `require('fs').appendFileSync(${JSON.stringify(path.join(directory, 'ran'))}, ${JSON.stringify(`${name}\n`)}); process.exit(${code})`],
});

// A lane that reports one passing, one failing and one skipped test, as the runner reporters do, then exits with 1.
const reportingLane = (name) => {
  const events = [
    ['t1', 'passes', 'PASS'], ['t2', 'breaks', 'FAIL'], ['t3', 'is skipped', 'SKIP'],
  ].flatMap(([id, title, status]) => [{ id, name: title, status: 'RUNNING' }, { id, name: title, status }])
    .map((event) => `${JSON.stringify(event)}\n`).join('');
  return {
    name,
    id: name.toLowerCase(),
    command: process.execPath,
    args: ['-e', `require('fs').appendFileSync(process.env.TEST_ALL_EVENT_FILE, ${JSON.stringify(events)}); process.exit(1)`],
  };
};

async function runLanes(suites, { isTTY = false, ...options } = {}) {
  rmSync(path.join(directory, 'ran'), { force: true });
  const output = new PassThrough();
  if (isTTY) Object.assign(output, { isTTY: true, rows: 24 });
  let text = '';
  output.on('data', (chunk) => { text += chunk; });
  const code = await runTestSuites(suites, { logPath: path.join(directory, 'log.txt'), output, ...options });
  let ran = [];
  try { ran = readFileSync(path.join(directory, 'ran'), 'utf8').trim().split('\n'); } catch { /* no lane ran */ }
  const summary = text.slice(text.lastIndexOf('Test summary')).trim().split('\n');
  return { code, ran, summary, text };
}

describe('runTestSuites', () => {
  it('stops at the first failing lane and lists the lanes it did not start', async () => {
    const { code, ran, summary } = await runLanes([lane('A', 0), lane('B', 3), lane('C', 0), lane('D', 0)]);
    assert.equal(code, 3);
    assert.deepEqual(ran, ['A', 'B']);
    assert.deepEqual(summary, [
      'Test summary',
      'A: 0 PASS · 0 FAIL · 0 SKIP',
      'B: 0 PASS · 0 FAIL · 0 SKIP',
      'C: not run',
      'D: not run',
    ]);
  });

  it('runs every lane with keepGoing and returns the first failing exit status', async () => {
    const { code, ran, summary } = await runLanes(
      [lane('A', 2), lane('B', 0), lane('C', 5)],
      { keepGoing: true },
    );
    assert.equal(code, 2);
    assert.deepEqual(ran, ['A', 'B', 'C']);
    assert.equal(summary.some((line) => line.endsWith('not run')), false);
  });

  it('lists no lane as not run when every lane passes', async () => {
    const { code, ran, summary } = await runLanes([lane('A', 0), lane('B', 0)]);
    assert.equal(code, 0);
    assert.deepEqual(ran, ['A', 'B']);
    assert.equal(summary.some((line) => line.endsWith('not run')), false);
  });

  it('lists nothing after a failure in the last lane', async () => {
    const { code, summary } = await runLanes([lane('A', 0), lane('B', 1)]);
    assert.equal(code, 1);
    assert.equal(summary.some((line) => line.endsWith('not run')), false);
  });

  it('does not start skipped lanes and marks them skipped in the summary', async () => {
    const { code, ran, summary } = await runLanes(
      [lane('A', 0), lane('B', 4), lane('C', 0)],
      { skip: ['b'] },
    );
    assert.equal(code, 0);
    assert.deepEqual(ran, ['A', 'C']);
    assert.deepEqual(summary.slice(1), [
      'A: 0 PASS · 0 FAIL · 0 SKIP', 'B: skipped', 'C: 0 PASS · 0 FAIL · 0 SKIP',
    ]);
  });

  it('marks a skipped lane after a stopping failure as skipped, not as not run', async () => {
    const { summary } = await runLanes([lane('A', 1), lane('B', 0), lane('C', 0)], { skip: ['c'] });
    assert.deepEqual(summary.slice(-2), ['B: not run', 'C: skipped']);
  });

  it('runs only the lanes named by only and marks the others skipped', async () => {
    const { code, ran, summary } = await runLanes(
      [lane('A', 3), lane('B', 0), lane('C', 0), lane('D', 0)],
      { only: ['b', 'd'] },
    );
    assert.equal(code, 0);
    assert.deepEqual(ran, ['B', 'D']);
    assert.deepEqual(summary.slice(1), [
      'A: skipped', 'B: 0 PASS · 0 FAIL · 0 SKIP', 'C: skipped', 'D: 0 PASS · 0 FAIL · 0 SKIP',
    ]);
  });

  it('refuses an unknown lane in only', async () => {
    await assert.rejects(runLanes([lane('A', 0)], { only: ['nope'] }), /Unknown lane: nope/);
  });

  it('refuses an unknown lane before starting any lane', async () => {
    await assert.rejects(
      runLanes([lane('A', 0), lane('B', 0)], { skip: ['b', 'nope'] }),
      /Unknown lane: nope\. Lanes: a, b/,
    );
    assert.throws(() => readFileSync(path.join(directory, 'ran')), { code: 'ENOENT' });
  });

  it('prints only failed tests and failed lanes with failuresOnly', async () => {
    const { code, text } = await runLanes(
      [reportingLane('A'), lane('B', 2), lane('C', 0)],
      { failuresOnly: true, keepGoing: true },
    );
    assert.equal(code, 1);
    assert.equal(text, 'FAIL [A] breaks\nERROR [B] (see log.txt)\n');
  });

  it('draws no live panel in a terminal with failuresOnly', async () => {
    const term = process.env.TERM;
    process.env.TERM = 'xterm-256color'; // TERM=dumb turns the panel off by itself
    try {
      const control = await runLanes([reportingLane('A')], { isTTY: true });
      assert.equal(control.text.includes('\x1b[?7l'), true);
      const { text } = await runLanes([reportingLane('A')], { failuresOnly: true, isTTY: true });
      assert.equal(text.includes('\x1b[?7l'), false);
      assert.equal(stripVTControlCharacters(text), 'FAIL [A] breaks\n');
    } finally {
      if (term === undefined) delete process.env.TERM;
      else process.env.TERM = term;
    }
  });
});

describe('parseArguments', () => {
  it('reads --keep-going and --failures-only', () => {
    assert.deepEqual(parseArguments([]), { keepGoing: false, failuresOnly: false, skip: [], only: [] });
    assert.deepEqual(
      parseArguments(['--keep-going', '--failures-only']),
      { keepGoing: true, failuresOnly: true, skip: [], only: [] },
    );
  });

  it('collects lanes from repeated and comma-separated --skip', () => {
    assert.deepEqual(
      parseArguments(['--skip', 'playwright,backend', '--skip=api-integration']).skip,
      ['playwright', 'backend', 'api-integration'],
    );
  });

  it('collects lanes from repeated and comma-separated --only', () => {
    assert.deepEqual(parseArguments(['--only', 'unit,component', '--only=playwright']).only, [
      'unit', 'component', 'playwright',
    ]);
  });

  it('refuses --skip or --only without a lane', () => {
    assert.throws(() => parseArguments(['--skip']), /--skip needs at least one lane/);
    assert.throws(() => parseArguments(['--only']), /--only needs at least one lane/);
    assert.throws(() => parseArguments(['--skip=']), /--skip needs at least one lane/);
  });

  it('refuses an unknown argument', () => {
    assert.throws(() => parseArguments(['--keepgoing']), /Unknown argument: --keepgoing/);
  });
});
