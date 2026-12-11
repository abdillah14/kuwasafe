import type { TestFileResult } from '@kuwasafe/core';
import type { KuwasafeReport } from './types.js';

// XML 1.0 forbids most control characters, even escaped.
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(text: string): string {
  return text
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const seconds = (ms: number): string => (ms / 1000).toFixed(3);

function suiteXml(file: TestFileResult): string {
  const failures =
    file.tests.filter((t) => t.status === 'failed').length +
    (file.tests.length === 0 && file.status === 'failed' ? 1 : 0);
  const skipped = file.tests.filter((t) => t.status === 'skipped' || t.status === 'todo').length;
  const cases = file.tests.map((test) => {
    const name = escapeXml(test.fullName);
    const classname = escapeXml(file.path);
    const open = `    <testcase classname="${classname}" name="${name}" time="${seconds(test.durationMs)}"`;
    if (test.status === 'passed' && test.flaky) {
      // The surefire convention for a test that failed and then passed: CI systems show it as flaky.
      const message = test.failureMessages.join('\n');
      const firstLine = message.split('\n')[0] ?? 'failed';
      return `${open}>\n      <flakyFailure message="${escapeXml(firstLine)}">${escapeXml(message)}</flakyFailure>\n    </testcase>`;
    }
    if (test.status === 'passed') return `${open}/>`;
    if (test.status === 'failed') {
      const message = test.failureMessages.join('\n');
      const firstLine = message.split('\n')[0] ?? 'failed';
      return `${open}>\n      <failure message="${escapeXml(firstLine)}">${escapeXml(message)}</failure>\n    </testcase>`;
    }
    return `${open}>\n      <skipped${test.status === 'todo' ? ' message="todo"' : ''}/>\n    </testcase>`;
  });
  if (file.tests.length === 0 && file.status === 'failed') {
    const message = file.errorMessage ?? 'The test file failed to load.';
    cases.push(
      `    <testcase classname="${escapeXml(file.path)}" name="(file failed to run)" time="0.000">\n      <error message="${escapeXml(message.split('\n')[0] ?? 'error')}">${escapeXml(message)}</error>\n    </testcase>`,
    );
  }
  const total = file.tests.length + (file.tests.length === 0 && file.status === 'failed' ? 1 : 0);
  return `  <testsuite name="${escapeXml(file.path)}" tests="${total}" failures="${failures}" errors="0" skipped="${skipped}" time="${seconds(file.durationMs)}">\n${cases.join('\n')}\n  </testsuite>`;
}

/** JUnit XML understood by CI systems (GitHub, GitLab, Jenkins, Azure DevOps). */
export function renderJUnit(report: KuwasafeReport): string {
  const { run } = report;
  const tests =
    run.stats.tests + run.files.filter((f) => f.tests.length === 0 && f.status === 'failed').length;
  const failures =
    run.stats.failed +
    run.files.filter((f) => f.tests.length === 0 && f.status === 'failed').length;
  const header = `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="${escapeXml(report.projectName ?? 'kuwasafe')}" tests="${tests}" failures="${failures}" errors="0" skipped="${run.stats.skipped + run.stats.todo}" time="${seconds(run.durationMs)}" timestamp="${escapeXml(run.startedAt)}">`;
  return `${header}\n${run.files.map(suiteXml).join('\n')}\n</testsuites>\n`;
}
