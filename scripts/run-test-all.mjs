#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { styleText } from 'node:util';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(scripts, '../my-react-flow-app');
const statusColors = { PASS: 'bgGreen', FAIL: 'bgRed', SKIP: 'bgBlue' };

export function nodeReporterOptions() {
  const reporter = path.join(scripts, 'test-all-node-reporter.mjs');
  return [process.env.NODE_OPTIONS, '--test-reporter=spec --test-reporter-destination=stdout',
    `--test-reporter=${JSON.stringify(reporter)} --test-reporter-destination=stdout`].filter(Boolean).join(' ');
}

function allSuites() {
  const vitest = ['--', '--reporter=default', `--reporter=${path.join(scripts, 'test-all-vitest-reporter.mjs')}`];
  const nodeEnv = { NODE_OPTIONS: nodeReporterOptions() };
  const pytestEnv = {
    PYTHONPATH: [scripts, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    PYTEST_PLUGINS: ['test_all_pytest', process.env.PYTEST_PLUGINS].filter(Boolean).join(','),
  };
  return [
    { name: 'Vitest unit', command: 'npm', args: ['run', 'test:unit', ...vitest] },
    { name: 'Vitest component', command: 'npm', args: ['run', 'test:component', ...vitest] },
    { name: 'Awareness / ESM', command: 'npm', args: ['run', 'test:awareness:esm'], env: nodeEnv },
    { name: 'Awareness / CJS', command: 'npm', args: ['run', 'test:awareness:cjs'], env: nodeEnv },
    { name: 'Provider retention', command: 'npm', args: ['run', 'test:provider-retention'], env: nodeEnv },
    { name: 'Hocuspocus', command: 'npm', args: ['--prefix', '../hocuspocus-server', 'test'], env: nodeEnv },
    { name: 'Script tests', command: process.execPath, args: ['--test', '../scripts/*.test.mjs'], env: nodeEnv },
    { name: 'Backend', command: process.execPath, args: ['../scripts/run-backend-pytest.mjs'], env: pytestEnv },
    { name: 'API integration', command: process.execPath, args: ['../scripts/run-test-stack.mjs', 'api-integration'], env: pytestEnv },
    { name: 'Playwright', command: 'npm', args: ['run', 'test:e2e'] },
  ];
}

function run({ command, args, env }, log, eventFile) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: frontend,
      env: { ...process.env, ...env, TEST_ALL_EVENT_FILE: eventFile },
      stdio: ['inherit', log, log],
    });
    child.once('error', (error) => writeSync(log, `${error.stack}\n`));
    child.once('close', (code, signal) => resolve(code ?? (signal ? 128 + constants.signals[signal] : 1)));
  });
}

function terminal(output, live) {
  let rows = 0;
  return (lines, panel = [], active = []) => {
    if (!live) {
      if (lines.length) output.write(`${lines.join('\n')}\n`);
      return;
    }
    const erase = rows ? `\x1b[${rows}A\x1b[0J` : '';
    const limit = Math.max(1, (output.rows || 24) - 1);
    const spacer = panel.length && panel.length < limit ? [''] : [];
    const room = Math.max(0, limit - panel.length - spacer.length);
    const running = active.slice(0, active.length > room ? Math.max(0, room - 1) : room)
      .map((name) => `RUNNING ${name}`);
    if (room && active.length > room) running.push(`RUNNING +${active.length - running.length} more`);
    const visible = [...spacer, ...panel, ...running].slice(0, limit);
    rows = visible.length;
    const completed = lines.length ? `${lines.join('\n')}\n` : '';
    // Disable wrapping only for the live rows, so each row erases cleanly.
    const frame = rows ? `\x1b[?7l${visible.join('\n')}\n\x1b[?7h` : '';
    if (erase || completed || frame) output.write(`${erase}${completed}${frame}`);
  };
}

const emptyCounts = () => ({ PASS: 0, FAIL: 0, SKIP: 0 });

function startLane(name) {
  return { name, selected: 0, collected: false, skips: new Set(), active: new Map(), results: new Map(), counts: emptyCounts() };
}

/**
 * Runs the lanes in order. By default the first failing lane stops the run; `keepGoing` runs every lane and returns
 * the exit status of the first one that failed. The summary lists each lane that ran, then each lane that did not.
 */
export async function runTestSuites(suites, {
  logPath = path.join(frontend, 'test-output.txt'), output = process.stdout, keepGoing = false,
} = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'test-all-'));
  const eventFile = path.join(directory, 'events.ndjson');
  const live = output.isTTY && process.env.TERM !== 'dumb';
  const render = terminal(output, live);
  const badge = (status) => {
    if (!live) return status;
    const colored = styleText(statusColors[status], status, { stream: output });
    // The terminal theme may map ANSI bright white to a different color.
    return colored === status ? status : `\x1b[38;2;255;255;255m${colored}\x1b[39m`;
  };
  const formatCounts = (counts, { colorZeros = true } = {}) => Object.keys(statusColors).map((status) => {
    const count = counts[status];
    return `${count} ${count === 0 && !colorZeros ? status : badge(status)}`;
  }).join(' · ');
  const plainTitle = (text) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ');
  let log;
  let events;
  try {
    log = openSync(logPath, 'w');
    events = openSync(eventFile, 'w+');
    const decoder = new StringDecoder('utf8');
    const buffer = Buffer.alloc(8192);
    let fragment = '';
    const totals = emptyCounts();
    const summary = [];
    let code = 0;
    let notRun = [];

    for (const [index, suite] of suites.entries()) {
      let lane = startLane(suite.name);
      let failedSublane = false;
      const errorLine = (name) => `ERROR [${name}] (see ${path.basename(logPath)})`;
      const finishLane = (exitCode, lines) => {
        summary.push({ name: lane.name, counts: lane.counts });
        if (exitCode && !lane.counts.FAIL) lines.push(errorLine(lane.name));
        lane = null;
      };
      const draw = (lines = []) => {
        if (!live) return render(lines);
        let plan = `Lane: ${suite.name} · between lanes`;
        if (lane) {
          const found = Math.max(lane.selected, lane.active.size + lane.results.size);
          plan = `Lane: ${lane.name}`;
          if (lane.collected || found) {
            plan += ` · ${found - lane.skips.size} to run · ${lane.skips.size} to skip`;
            if (!lane.collected) plan += ' · found so far';
          } else {
            plan += ' · collecting tests';
          }
        }
        render(lines, [`Total: ${formatCounts(totals)}`, plan], lane ? [...lane.active.values()] : []);
      };
      const drain = () => {
        let count;
        let received = '';
        while ((count = readSync(events, buffer)) > 0) received += decoder.write(buffer.subarray(0, count));
        if (!received) return;
        const records = (fragment + received).split('\n');
        fragment = records.pop();
        const lines = [];
        for (const record of records) {
          const event = JSON.parse(record);
          if (event.lane) {
            if (event.exitCode === undefined) {
              lane = startLane(`${suite.name} / ${event.lane}`);
            } else {
              failedSublane ||= event.exitCode !== 0;
              finishLane(event.exitCode, lines);
            }
            continue;
          }
          if (event.collection) {
            const { selected, skipped, complete } = event.collection;
            lane.selected += selected;
            lane.collected ||= complete;
            for (const id of skipped) lane.skips.add(id);
            continue;
          }
          const { id, name, status, titlePrefix } = event;
          const title = plainTitle(name);
          const styledTitle = live && titlePrefix !== undefined ? styleText('bold', title, { stream: output }) : title;
          const label = `[${lane.name}] ${plainTitle(titlePrefix ?? '')}${styledTitle}`;
          const previous = lane.results.get(id);
          if (previous) {
            lane.counts[previous]--;
            totals[previous]--;
            lane.results.delete(id);
          }
          if (status === 'RUNNING') {
            lane.active.set(id, label);
            if (!live) lines.push(`RUNNING ${label}`);
          } else {
            lane.active.delete(id);
            lane.results.set(id, status);
            lane.counts[status]++;
            totals[status]++;
            if (status === 'SKIP') lane.skips.add(id);
            else lane.skips.delete(id);
            lines.push(`${badge(status)} ${label}`);
          }
        }
        draw(lines);
      };
      draw();

      const timer = setInterval(drain, 40);
      let exitCode;
      try {
        exitCode = await run(suite, log, eventFile);
        code ||= exitCode;
        drain();
      } finally {
        clearInterval(timer);
        render([]);
      }
      const lines = [];
      if (lane) finishLane(exitCode, lines);
      else if (exitCode && !failedSublane) lines.push(errorLine(suite.name));
      render(lines);
      if (exitCode && !keepGoing) {
        notRun = suites.slice(index + 1);
        break;
      }
    }
    const summaryLines = summary.map(({ name, counts }) => `${name}: ${formatCounts(counts, { colorZeros: false })}`);
    const notRunLines = notRun.map(({ name }) => `${name}: not run`);
    render(['Test summary', ...summaryLines, ...notRunLines]);
    return code;
  } finally {
    if (events !== undefined) closeSync(events);
    if (log !== undefined) closeSync(log);
    rmSync(directory, { recursive: true, force: true });
  }
}

export function parseArguments(args) {
  const options = { keepGoing: false };
  for (const arg of args) {
    if (arg === '--keep-going') options.keepGoing = true;
    else throw new Error(`Unknown argument: ${arg}. Usage: run-test-all.mjs [--keep-going]`);
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await runTestSuites(allSuites(), parseArguments(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
