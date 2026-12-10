import { reportCollection, reportTest } from './test-all-events.mjs';

function reportCase(test, status) {
  const titles = test.titlePath().filter(Boolean);
  const parent = titles.at(-2);
  reportTest(test.id, titles.at(-1), status, parent ? `${parent} › ` : '');
}

export default class TestAllPlaywrightReporter {
  onBegin(_config, suite) {
    const tests = suite.allTests();
    const skipped = tests.filter((test) => test.expectedStatus === 'skipped').map((test) => test.id);
    reportCollection(tests.length, skipped, true);
  }

  onTestBegin(test) {
    reportCase(test, 'RUNNING');
  }

  onTestEnd(test, result) {
    const status = result.status === 'skipped' ? 'SKIP' : result.status === test.expectedStatus ? 'PASS' : 'FAIL';
    reportCase(test, status);
  }
}
