import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';

import { parseArguments, runTestSuites } from './run-test-all.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'run-test-all-test-'));
after(() => rmSync(directory, { recursive: true, force: true }));

// A lane that exits with `code` and records that it ran.
const lane = (name, code) => ({
  name,
  command: process.execPath,
  args: ['-e', `require('fs').appendFileSync(${JSON.stringify(path.join(directory, 'ran'))}, ${JSON.stringify(`${name}\n`)}); process.exit(${code})`],
});

async function runLanes(suites, options = {}) {
  rmSync(path.join(directory, 'ran'), { force: true });
  const output = new PassThrough();
  let text = '';
  output.on('data', (chunk) => { text += chunk; });
  const code = await runTestSuites(suites, { logPath: path.join(directory, 'log.txt'), output, ...options });
  let ran = [];
  try { ran = readFileSync(path.join(directory, 'ran'), 'utf8').trim().split('\n'); } catch { /* no lane ran */ }
  const summary = text.slice(text.lastIndexOf('Test summary')).trim().split('\n');
  return { code, ran, summary };
}

describe('runTestSuites', () => {
  it('stops at the first failing lane and lists the lanes it did not start', async () => {
    const { code, ran, summary } = await runLanes([lane('A', 0), lane('B', 3), lane('C', 0), lane('D', 0)]);
    assert.equal(code, 3);
    assert.deepEqual(ran, ['A', 'B']);
    assert.deepEqual(summary.slice(-2), ['C: not run', 'D: not run']);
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
});

describe('parseArguments', () => {
  it('reads --keep-going', () => {
    assert.deepEqual(parseArguments([]), { keepGoing: false });
    assert.deepEqual(parseArguments(['--keep-going']), { keepGoing: true });
  });

  it('refuses an unknown argument', () => {
    assert.throws(() => parseArguments(['--keepgoing']), /Unknown argument: --keepgoing/);
  });
});
