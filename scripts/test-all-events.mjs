import { appendFileSync } from 'node:fs';

// Keep these records separate from runner stdout/stderr, including test logs.
function report(event) {
  const file = process.env.TEST_ALL_EVENT_FILE;
  if (file) appendFileSync(file, `${JSON.stringify(event)}\n`);
}

export function reportTest(id, name, status, titlePrefix) {
  report({ id, name, status, titlePrefix });
}

export function reportCollection(selected, skipped = [], complete = false) {
  report({ collection: { selected, skipped, complete } });
}

// A lane starts without an exit code and ends with one, even if no tests ran.
export function reportLane(lane, exitCode) {
  report({ lane, exitCode });
}
