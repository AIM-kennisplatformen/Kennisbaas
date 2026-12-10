import { reportCollection, reportTest } from './test-all-events.mjs';

export default async function reportNodeTests(events) {
  const queued = new Map();
  const running = new Map();
  let nextId = 0;
  for await (const { type, data } of events) {
    if (!['test:enqueue', 'test:dequeue', 'test:complete'].includes(type)) continue;
    const { file, line, column, nesting, name } = data;
    // Isolated test files also emit events, but are not individual tests.
    if (nesting === 0 && name === file) continue;
    const key = JSON.stringify([file, line, column, nesting, name]);
    if (type === 'test:enqueue') {
      // When Node drains its queue, dequeue can report the parent's type.
      const types = queued.get(key) ?? [];
      types.push(data.type);
      queued.set(key, types);
      if (data.type === 'test') reportCollection(1);
    } else if (type === 'test:dequeue') {
      const types = queued.get(key);
      const testType = types?.shift() ?? data.type;
      if (!types?.length) queued.delete(key);
      if (testType !== 'test') continue;
      const id = ++nextId;
      const ids = running.get(key) ?? [];
      ids.push(id);
      running.set(key, ids);
      reportTest(id, name, 'RUNNING');
    } else if (data.details.type === 'test') {
      const ids = running.get(key);
      const id = ids?.shift() ?? ++nextId;
      if (!ids?.length) running.delete(key);
      reportTest(id, name, data.skip || data.todo ? 'SKIP' : data.details.passed ? 'PASS' : 'FAIL');
    }
  }
}
