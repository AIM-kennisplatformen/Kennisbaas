import { reportCollection, reportTest } from './test-all-events.mjs';

function reportCase(test, status) {
  const prefix = test.parent.type === 'suite' ? `${test.parent.name} > ` : '';
  reportTest(test.id, test.name, status, prefix);
}

export default class TestAllVitestReporter {
  onTestRunStart(specifications) {
    this.uncollected = specifications.length;
    if (!this.uncollected) reportCollection(0, [], true);
  }

  onTestModuleCollected(module) {
    const tests = [...module.children.allTests()];
    const skipped = tests.filter((test) => test.result().state === 'skipped').map((test) => test.id);
    reportCollection(tests.length, skipped, --this.uncollected === 0);
  }

  onTestCaseReady(test) {
    reportCase(test, 'RUNNING');
  }

  onTestCaseResult(test) {
    const status = { passed: 'PASS', failed: 'FAIL', skipped: 'SKIP' }[test.result().state];
    reportCase(test, status);
  }
}
